package com.currency;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Exchange rates (relative to 1 USD) + 30 day rate history.
 * - Live rates: open.er-api.com (cached 1 hour). If it fails, sample rates are used.
 * - History: api.frankfurter.dev (cached 1 hour per currency pair).
 */
public class RateService {

    private static final String LIVE_URL = "https://open.er-api.com/v6/latest/USD";
    private static final long CACHE_MS = 60L * 60 * 1000; // 1 hour

    private static final String[] CODES = {
        "USD", "INR", "EUR", "GBP", "JPY", "AUD", "CAD", "CHF", "CNY", "SGD"
    };

    private final HttpClient client = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .build();

    private final Map<String, Double> rates = new LinkedHashMap<>();
    private long lastFetch = 0;
    private String source = "fallback";

    private final Map<String, List<Map<String, Object>>> historyCache = new ConcurrentHashMap<>();
    private final Map<String, Long> historyTime = new ConcurrentHashMap<>();

    public RateService() {
        loadFallback();
    }

    // Sample rates used when the live API is not reachable
    private void loadFallback() {
        rates.clear();
        rates.put("USD", 1.0);
        rates.put("INR", 83.0);
        rates.put("EUR", 0.92);
        rates.put("GBP", 0.79);
        rates.put("JPY", 150.0);
        rates.put("AUD", 1.52);
        rates.put("CAD", 1.36);
        rates.put("CHF", 0.88);
        rates.put("CNY", 7.2);
        rates.put("SGD", 1.34);
        source = "fallback";
    }

    public synchronized void refreshIfNeeded() {
        if (System.currentTimeMillis() - lastFetch < CACHE_MS) {
            return;
        }
        lastFetch = System.currentTimeMillis();
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(LIVE_URL))
                    .timeout(Duration.ofSeconds(8))
                    .GET()
                    .build();
            String body = client.send(request, HttpResponse.BodyHandlers.ofString()).body();

            Map<String, Double> fresh = new LinkedHashMap<>();
            for (String code : CODES) {
                Matcher m = Pattern.compile("\"" + code + "\"\\s*:\\s*([0-9.]+)").matcher(body);
                if (m.find()) {
                    fresh.put(code, Double.parseDouble(m.group(1)));
                }
            }
            if (fresh.size() == CODES.length) {
                rates.clear();
                rates.putAll(fresh);
                source = "live";
            }
        } catch (Exception e) {
            System.out.println("Live rates not available, using stored rates: " + e.getMessage());
        }
    }

    public synchronized Map<String, Double> getRates() {
        return new LinkedHashMap<>(rates);
    }

    public synchronized String getSource() {
        return source;
    }

    public synchronized boolean supports(String code) {
        return rates.containsKey(code);
    }

    // Core logic: amount / rate(from) * rate(to)
    public synchronized double convert(double amount, String from, String to) {
        return amount / rates.get(from) * rates.get(to);
    }

    /** Last 30 days of rates for 1 [from] in [to]: list of {date, rate}. */
    public List<Map<String, Object>> history(String from, String to) throws Exception {
        String key = from + "-" + to;
        Long time = historyTime.get(key);
        if (time != null && System.currentTimeMillis() - time < CACHE_MS) {
            return historyCache.get(key);
        }

        LocalDate end = LocalDate.now();
        LocalDate start = end.minusDays(30);
        String url = "https://api.frankfurter.dev/v1/" + start + ".." + end
                + "?base=" + from + "&symbols=" + to;

        HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofSeconds(8))
                .GET()
                .build();
        HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) {
            throw new RuntimeException("History API status " + response.statusCode());
        }

        // Looks for pairs like  "2026-11-20":{"INR":83.55}
        Matcher m = Pattern
                .compile("\"(\\d{4}-\\d{2}-\\d{2})\"\\s*:\\s*\\{\\s*\"[A-Z]{3}\"\\s*:\\s*([0-9.]+)")
                .matcher(response.body());

        List<Map<String, Object>> list = new ArrayList<>();
        while (m.find()) {
            Map<String, Object> point = new LinkedHashMap<>();
            point.put("date", m.group(1));
            point.put("rate", Double.parseDouble(m.group(2)));
            list.add(point);
        }

        historyCache.put(key, list);
        historyTime.put(key, System.currentTimeMillis());
        return list;
    }
}
