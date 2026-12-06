package com.currency;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;

public class Main {

    private static final RateService rates = new RateService();
    private static final Database db = new Database();
    private static final ClerkAuth clerkAuth = new ClerkAuth();
    private static final AdvancedService advanced = new AdvancedService(db);

    interface Route {
        void handle(HttpExchange ex) throws Exception;
    }

    public static void main(String[] args) throws Exception {
        db.init();
        advanced.init();
        Executors.newSingleThreadScheduledExecutor().scheduleWithFixedDelay(advanced::checkAlerts, 0, 5, java.util.concurrent.TimeUnit.MINUTES);

        int port = Integer.parseInt(System.getenv().getOrDefault("PORT", "8080"));
        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        server.setExecutor(Executors.newFixedThreadPool(8));

        server.createContext("/api/clerk-check", safe(Main::handleClerkCheck));
        server.createContext("/api/rates", safe(Main::handleRates));
        server.createContext("/api/convert", safe(Main::handleConvert));
        server.createContext("/api/chart", safe(Main::handleChart));
        server.createContext("/api/register", safe(Main::handleLegacyDisabled));
        server.createContext("/api/login", safe(Main::handleLegacyDisabled));
        server.createContext("/api/logout", safe(Main::handleLegacyDisabled));
        server.createContext("/api/me", safe(Main::handleMe));
        server.createContext("/api/stats", safe(Main::handleStats));
        server.createContext("/api/alerts", safe(Main::handleAlerts));
        server.createContext("/api/alerts/add", safe(Main::handleAlertAdd));
        server.createContext("/api/alerts/remove", safe(Main::handleAlertRemove));
        server.createContext("/api/insights", safe(Main::handleInsights));
        server.createContext("/api/history/clear", safe(Main::handleHistoryClear));
        server.createContext("/api/history", safe(Main::handleHistory));
        server.createContext("/api/favorites/add", safe(Main::handleFavoriteAdd));
        server.createContext("/api/favorites/remove", safe(Main::handleFavoriteRemove));
        server.createContext("/api/favorites", safe(Main::handleFavorites));
        server.createContext("/", safe(Main::handleStatic));

        server.start();
        System.out.println("Server started: http://localhost:" + port);
    }

    // =============== Clerk verification test ===============

    private static void handleClerkCheck(HttpExchange ex) throws Exception {
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        if (!isMethod(ex, "GET")) return;
        ClerkAuth.ClerkUser user = clerkAuth.authenticate(ex);
        if (user == null) {
            error(ex, 401, "Authentication required");
            return;
        }
        json(ex, 200, Map.of("authenticated", true, "userId", user.userId()));
    }

    // =============== Currency APIs ===============

    private static void handleRates(HttpExchange ex) throws Exception {
        if (!isMethod(ex, "GET") || requireUser(ex) == null) return;
        rates.refreshIfNeeded();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("base", "USD");
        out.put("source", rates.getSource());
        out.put("rates", rates.getRates());
        json(ex, 200, out);
    }

    private static void handleConvert(HttpExchange ex) throws Exception {
        // GET previews a conversion. POST records an explicit conversion.
        boolean save = "POST".equalsIgnoreCase(ex.getRequestMethod());
        if (!save && !isMethod(ex, "GET")) return;
        Database.UserInfo user = requireUser(ex);
        if (user == null) return;
        rates.refreshIfNeeded();

        Map<String, String> q = save ? readForm(ex) : parseQuery(ex.getRequestURI().getRawQuery());
        String from = q.getOrDefault("from", "").toUpperCase();
        String to = q.getOrDefault("to", "").toUpperCase();

        if (!rates.supports(from) || !rates.supports(to)) {
            error(ex, 400, "Invalid currency code");
            return;
        }

        double amount;
        try {
            amount = Double.parseDouble(q.getOrDefault("amount", ""));
        } catch (NumberFormatException e) {
            error(ex, 400, "Amount must be a number");
            return;
        }
        if (Double.isNaN(amount) || Double.isInfinite(amount) || amount < 0 || amount > 1_000_000_000_000d) {
            error(ex, 400, "Amount must be between zero and 1 trillion");
            return;
        }

        double result = round(rates.convert(amount, from, to), 2);
        double rate = round(rates.convert(1, from, to), 6);
        amount = round(amount, 2);

        if (save) {
            db.addHistory(user.id(), from, to, amount, result, rate);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("from", from);
        out.put("to", to);
        out.put("amount", amount);
        out.put("result", result);
        out.put("rate", rate);
        out.put("source", rates.getSource());
        out.put("saved", save);
        json(ex, 200, out);
    }

    private static void handleChart(HttpExchange ex) throws Exception {
        if (!isMethod(ex, "GET") || requireUser(ex) == null) return;
        Map<String, String> q = parseQuery(ex.getRequestURI().getRawQuery());
        String from = q.getOrDefault("from", "").toUpperCase();
        String to = q.getOrDefault("to", "").toUpperCase();

        if (!rates.supports(from) || !rates.supports(to)) {
            error(ex, 400, "Invalid currency code");
            return;
        }
        if (from.equals(to)) {
            error(ex, 400, "Choose two different currencies");
            return;
        }

        try {
            int days = days(q);
            List<Map<String, Object>> points;
            String source;
            try { points = advanced.chart(from, to, days); source = "Frankfurter reference rates"; }
            catch (Exception unavailable) { if (days != 30) throw unavailable; points = rates.history(from, to); source = "Existing historical rate provider"; }
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("from", from);
            out.put("to", to);
            out.put("points", points);
            out.put("source", source);
            json(ex, 200, out);
        } catch (Exception e) {
            System.out.println("Chart error: " + e.getMessage());
            error(ex, 502, "Rate history is not available right now");
        }
    }

    private static int days(Map<String,String> q) {
        int d=Integer.parseInt(q.getOrDefault("days","30"));
        if(d!=7 && d!=30 && d!=90 && d!=365) throw new IllegalArgumentException("Invalid range");
        return d;
    }
    private static void handleAlerts(HttpExchange ex)throws Exception {
        if(!isMethod(ex,"GET"))return; var user=requireUser(ex); if(user==null)return;
        json(ex,200,Map.of("alerts",advanced.list(user.id()),"emailConfigured",advanced.emailConfigured(),"aiConfigured",advanced.aiConfigured()));
    }
    private static void handleAlertAdd(HttpExchange ex)throws Exception {
        if(!isMethod(ex,"POST"))return; var user=requireUser(ex);if(user==null)return;
        var f=readForm(ex);String from=f.getOrDefault("from",""),to=f.getOrDefault("to",""),direction=f.getOrDefault("direction","");
        try { double target=Double.parseDouble(f.getOrDefault("target","")); boolean email="true".equals(f.get("email"));
            if(!from.matches("[A-Z]{3}")||!to.matches("[A-Z]{3}")||!rates.supports(from)||!rates.supports(to)||from.equals(to)||!Double.isFinite(target)||target<=0||target>1e12||!List.of("ABOVE","BELOW").contains(direction))throw new IllegalArgumentException("Invalid pair, target or direction");
            if(email&&!advanced.emailConfigured())throw new IllegalArgumentException("Email is not configured");
            advanced.add(user.id(),from,to,target,direction,email);json(ex,200,Map.of("ok",true));
        }catch(IllegalArgumentException e){error(ex,400,e.getMessage());}
    }
    private static void handleAlertRemove(HttpExchange ex)throws Exception {
        if(!isMethod(ex,"POST"))return;var user=requireUser(ex);if(user==null)return;
        advanced.remove(user.id(),readForm(ex).getOrDefault("id",""));json(ex,200,Map.of("ok",true));
    }
    private static void handleInsights(HttpExchange ex)throws Exception {
        if(!isMethod(ex,"POST"))return;var user=requireUser(ex);if(user==null)return;
        var f=readForm(ex);String from=f.getOrDefault("from",""),to=f.getOrDefault("to","");
        if(!from.matches("[A-Z]{3}")||!to.matches("[A-Z]{3}")||from.equals(to)||!rates.supports(from)||!rates.supports(to)){error(ex,400,"Invalid pair");return;}
        try{json(ex,200,Map.of("text",advanced.ai(user.id(),from,to,days(f))));}catch(IllegalStateException e){error(ex,400,e.getMessage());}catch(Exception e){error(ex,502,"AI insights unavailable; check server configuration and provider availability.");}
    }

    // Clerk is now the only login system. Old database records are preserved.
    private static void handleLegacyDisabled(HttpExchange ex) throws Exception {
        error(ex, 410, "Use Clerk authentication");
    }

    private static void handleMe(HttpExchange ex) throws Exception {
        if (!isMethod(ex, "GET")) return;
        ClerkAuth.ClerkUser identity = clerkAuth.authenticate(ex);
        if (identity == null) {
            error(ex, 401, "Authentication required");
            return;
        }
        db.getOrCreateClerkUser(identity.userId());
        json(ex, 200, Map.of("loggedIn", true, "userId", identity.userId()));
    }

    private static void handleStats(HttpExchange ex) throws Exception {
        if (!isMethod(ex, "GET")) return;
        Database.UserInfo user = requireUser(ex);
        if (user == null) return;
        json(ex, 200, db.getStats(user.id()));
    }

    // =============== History APIs (login required) ===============

    private static void handleHistory(HttpExchange ex) throws Exception {
        if (!isMethod(ex, "GET")) return;
        Database.UserInfo user = requireUser(ex);
        if (user == null) return;
        json(ex, 200, db.getHistory(user.id()));
    }

    private static void handleHistoryClear(HttpExchange ex) throws Exception {
        if (!isMethod(ex, "POST")) return;
        Database.UserInfo user = requireUser(ex);
        if (user == null) return;
        db.clearHistory(user.id());
        json(ex, 200, Map.of("ok", true));
    }

    // =============== Favourite APIs (login required) ===============

    private static void handleFavorites(HttpExchange ex) throws Exception {
        if (!isMethod(ex, "GET")) return;
        Database.UserInfo user = requireUser(ex);
        if (user == null) return;
        json(ex, 200, db.getFavorites(user.id()));
    }

    private static void handleFavoriteAdd(HttpExchange ex) throws Exception {
        if (!isMethod(ex, "POST")) return;
        Database.UserInfo user = requireUser(ex);
        if (user == null) return;

        Map<String, String> form = readForm(ex);
        String from = form.getOrDefault("from", "").toUpperCase();
        String to = form.getOrDefault("to", "").toUpperCase();
        if (!rates.supports(from) || !rates.supports(to) || from.equals(to)) {
            error(ex, 400, "Choose two different valid currencies");
            return;
        }
        db.addFavorite(user.id(), from, to);
        json(ex, 200, Map.of("ok", true));
    }

    private static void handleFavoriteRemove(HttpExchange ex) throws Exception {
        if (!isMethod(ex, "POST")) return;
        Database.UserInfo user = requireUser(ex);
        if (user == null) return;

        Map<String, String> form = readForm(ex);
        db.removeFavorite(user.id(), form.getOrDefault("from", "").toUpperCase(),
                form.getOrDefault("to", "").toUpperCase());
        json(ex, 200, Map.of("ok", true));
    }

    // =============== Website files (static folder) ===============

    private static void handleStatic(HttpExchange ex) throws Exception {
        String path = ex.getRequestURI().getPath();
        if (path.equals("/")) {
            path = "/index.html";
        }

        Path base = Paths.get("static").toAbsolutePath().normalize();
        Path file = base.resolve(path.substring(1)).normalize();

        if (!file.startsWith(base) || !Files.isRegularFile(file)) {
            send(ex, 404, "text/plain; charset=utf-8", "404 - Not Found");
            return;
        }

        byte[] data = Files.readAllBytes(file);
        ex.getResponseHeaders().set("Content-Type", contentType(file.toString()));
        ex.sendResponseHeaders(200, data.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(data);
        }
    }

    // =============== Helpers ===============

    private static HttpHandler safe(Route route) {
        return ex -> {
            try {
                route.handle(ex);
            } catch (Exception e) {
                e.printStackTrace();
                try {
                    error(ex, 500, "Server error");
                } catch (Exception ignored) {
                    // response was already started
                }
            } finally {
                ex.close();
            }
        };
    }

    private static Database.UserInfo requireUser(HttpExchange ex) throws Exception {
        ClerkAuth.ClerkUser identity = clerkAuth.authenticate(ex);
        if (identity == null) {
            error(ex, 401, "Authentication required");
            return null;
        }
        return db.getOrCreateClerkUser(identity.userId());
    }

    private static boolean isMethod(HttpExchange ex, String method) throws IOException {
        if (!ex.getRequestMethod().equalsIgnoreCase(method)) {
            error(ex, 405, "Method not allowed");
            return false;
        }
        return true;
    }

    private static Map<String, String> readForm(HttpExchange ex) throws IOException {
        String body = new String(ex.getRequestBody().readNBytes(10_000), StandardCharsets.UTF_8);
        return parseQuery(body);
    }

    private static Map<String, String> parseQuery(String raw) {
        Map<String, String> map = new HashMap<>();
        if (raw == null || raw.isEmpty()) return map;
        for (String pair : raw.split("&")) {
            String[] kv = pair.split("=", 2);
            String key = URLDecoder.decode(kv[0], StandardCharsets.UTF_8);
            String val = kv.length > 1 ? URLDecoder.decode(kv[1], StandardCharsets.UTF_8) : "";
            map.put(key, val);
        }
        return map;
    }

    private static double round(double value, int places) {
        double factor = Math.pow(10, places);
        return Math.round(value * factor) / factor;
    }

    private static String contentType(String name) {
        if (name.endsWith(".html")) return "text/html; charset=utf-8";
        if (name.endsWith(".css")) return "text/css; charset=utf-8";
        if (name.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private static void json(HttpExchange ex, int status, Object body) throws IOException {
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        send(ex, status, "application/json; charset=utf-8", Json.toJson(body));
    }

    private static void error(HttpExchange ex, int status, String message) throws IOException {
        json(ex, status, Map.of("error", message));
    }

    private static void send(HttpExchange ex, int status, String type, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", type);
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }
}
