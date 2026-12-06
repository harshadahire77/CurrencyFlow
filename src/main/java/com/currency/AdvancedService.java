package com.currency;

import com.nimbusds.jose.util.JSONObjectUtils;
import java.net.URI;
import java.net.http.*;
import java.time.*;
import java.sql.*;
import java.util.*;
import java.util.concurrent.*;

/** Optional external services. Never expose API secrets to the browser. */
final class AdvancedService {
    private final Database db;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).build();
    private final Map<String, Cached> charts = new ConcurrentHashMap<>();
    private final Map<Long, Long> aiCooldown = new ConcurrentHashMap<>();
    private record Cached(long at, List<Map<String,Object>> points) {}
    AdvancedService(Database db) { this.db = db; }
    private static String env(String k) { return System.getenv().getOrDefault(k, "").trim(); }
    boolean emailConfigured() { return !env("RESEND_API_KEY").isEmpty() && !env("ALERT_FROM_EMAIL").isEmpty() && !env("CLERK_SECRET_KEY").isEmpty(); }
    boolean aiConfigured() { return !env("OPENAI_API_KEY").isEmpty() && !env("OPENAI_MODEL").isEmpty(); }
    private String request(String url, String key, Map<String,Object> body, String idem) throws Exception {
        var b = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(20));
        if (!key.isEmpty()) b.header("Authorization", "Bearer " + key);
        if (!idem.isEmpty()) b.header("Idempotency-Key", idem);
        if (body == null) b.GET(); else b.header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(Json.toJson(body)));
        var r = http.send(b.build(), HttpResponse.BodyHandlers.ofString());
        if (r.statusCode() < 200 || r.statusCode() >= 300) throw new java.io.IOException("External service returned HTTP " + r.statusCode());
        return r.body();
    }
    List<Map<String,Object>> chart(String from, String to, int days) throws Exception {
        String key = from + "/" + to + "/" + days;
        Cached old = charts.get(key); long now = System.currentTimeMillis();
        if (old != null && now - old.at < 900_000) return old.points;
        LocalDate end = LocalDate.now(ZoneOffset.UTC), start = end.minusDays(days - 1L);
        // Frankfurter v2 CSV: date,base,quote,rate. Read by header rather than position.
        String csv = request("https://api.frankfurter.dev/v2/rates.csv?base="+from+"&quotes="+to+"&from="+start+"&to="+end, "", null, "");
        String[] lines = csv.strip().split("\\R");
        String[] headers = lines[0].replace("\ufeff", "").replace("\"", "").split(",");
        int date = Arrays.asList(headers).indexOf("date"), rate = Arrays.asList(headers).indexOf("rate");
        if (date < 0 || rate < 0) throw new java.io.IOException("Unexpected historical data format");
        TreeMap<String,Double> sorted = new TreeMap<>();
        for (int i=1;i<lines.length;i++) {
            String[] p=lines[i].replace("\"", "").split(",");
            if(p.length<=Math.max(date,rate)) continue;
            LocalDate day=LocalDate.parse(p[date].trim()); double v=Double.parseDouble(p[rate].trim());
            if (!day.isBefore(start) && !day.isAfter(end) && Double.isFinite(v) && v>0) sorted.put(day.toString(),v);
        }
        if (sorted.size()<2) throw new java.io.IOException("Not enough reference-rate observations");
        List<Map<String,Object>> points = new ArrayList<>();
        sorted.forEach((d,v)->points.add(Map.of("date",d,"rate",v)));
        if(charts.size()>500) charts.clear(); charts.put(key,new Cached(now,List.copyOf(points)));
        return points;
    }
    void init() throws SQLException {
        try(Connection c=db.conn(); Statement s=c.createStatement()) {
            s.execute("CREATE TABLE IF NOT EXISTS rate_alerts (id VARCHAR(36) PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id), from_cur VARCHAR(3) NOT NULL, to_cur VARCHAR(3) NOT NULL, target DOUBLE PRECISION NOT NULL, direction VARCHAR(5) NOT NULL, email_requested BOOLEAN NOT NULL, status VARCHAR(16) NOT NULL, observed DOUBLE PRECISION, observed_date VARCHAR(10), email_status VARCHAR(24) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)");
        }
    }
    synchronized void add(long uid,String from,String to,double target,String direction,boolean email) throws SQLException {
        try(Connection c=db.conn()) {
            try(PreparedStatement p=c.prepareStatement("SELECT COUNT(*) FROM rate_alerts WHERE user_id=?")) {p.setLong(1,uid);try(ResultSet r=p.executeQuery()){r.next();if(r.getLong(1)>=20)throw new IllegalArgumentException("Maximum 20 alerts; remove an old alert first.");}}
            try(PreparedStatement p=c.prepareStatement("INSERT INTO rate_alerts(id,user_id,from_cur,to_cur,target,direction,email_requested,status,email_status) VALUES(?,?,?,?,?,?,?,'ACTIVE',?)")) {p.setString(1,UUID.randomUUID().toString());p.setLong(2,uid);p.setString(3,from);p.setString(4,to);p.setDouble(5,target);p.setString(6,direction);p.setBoolean(7,email);p.setString(8,email?"PENDING":"NOT_REQUESTED");p.executeUpdate();}
        }
    }
    List<Map<String,Object>> list(long uid) throws SQLException {
        List<Map<String,Object>> out=new ArrayList<>();
        try(Connection c=db.conn(); PreparedStatement p=c.prepareStatement("SELECT id,from_cur,to_cur,target,direction,status,observed,observed_date,email_status,created_at FROM rate_alerts WHERE user_id=? ORDER BY created_at DESC")) {
            p.setLong(1,uid);try(ResultSet r=p.executeQuery()){while(r.next()){Map<String,Object> m=new LinkedHashMap<>();m.put("id",r.getString(1));m.put("from",r.getString(2));m.put("to",r.getString(3));m.put("target",r.getDouble(4));m.put("direction",r.getString(5));m.put("status",r.getString(6));m.put("observed",r.getObject(7));m.put("date",r.getString(8));m.put("emailStatus",r.getString(9));m.put("created",String.valueOf(r.getTimestamp(10)));out.add(m);}}
        } return out;
    }
    void remove(long uid,String id)throws SQLException {try(Connection c=db.conn();PreparedStatement p=c.prepareStatement("DELETE FROM rate_alerts WHERE user_id=? AND id=?")){p.setLong(1,uid);p.setString(2,id);p.executeUpdate();}}
    private record Alert(String id,String clerk,String from,String to,double target,String direction,boolean email){}
    void checkAlerts() {
        try {
            List<Alert> all=new ArrayList<>();
            try(Connection c=db.conn();PreparedStatement p=c.prepareStatement("SELECT a.id,u.clerk_id,a.from_cur,a.to_cur,a.target,a.direction,a.email_requested FROM rate_alerts a JOIN clerk_users u ON u.user_id=a.user_id WHERE a.status='ACTIVE'" );ResultSet r=p.executeQuery()){while(r.next())all.add(new Alert(r.getString(1),r.getString(2),r.getString(3),r.getString(4),r.getDouble(5),r.getString(6),r.getBoolean(7)));}
            Map<String,Map<String,Object>> quotes=new HashMap<>();
            for(Alert a:all) try {
                String k=a.from+"/"+a.to;
                if(!quotes.containsKey(k)) quotes.put(k,JSONObjectUtils.parse(request("https://api.frankfurter.dev/v2/rate/"+k,"",null,"")));
                Map<String,Object> q=quotes.get(k);double v=((Number)q.get("rate")).doubleValue();String date=String.valueOf(q.get("date"));
                LocalDate observed=LocalDate.parse(date),today=LocalDate.now(ZoneOffset.UTC);
                if(!Double.isFinite(v)||v<=0||observed.isBefore(today.minusDays(7))||observed.isAfter(today))continue;
                if(!(a.direction.equals("ABOVE")?v>=a.target:v<=a.target)) continue;
                try(Connection c=db.conn();PreparedStatement p=c.prepareStatement("UPDATE rate_alerts SET status='TRIGGERED',observed=?,observed_date=?,email_status=? WHERE id=? AND status='ACTIVE'")){
                    p.setDouble(1,v);p.setString(2,date);p.setString(3,a.email?"SENDING":"NOT_REQUESTED");p.setString(4,a.id);if(p.executeUpdate()!=1)continue;
                }
                if(a.email){String state;try{sendEmail(a,v,date);state="ACCEPTED";}catch(Exception e){state="FAILED";}try(Connection c=db.conn();PreparedStatement p=c.prepareStatement("UPDATE rate_alerts SET email_status=? WHERE id=?")){p.setString(1,state);p.setString(2,a.id);p.executeUpdate();}}
            }catch(Exception e){System.err.println("Rate alert check could not complete for one pair.");}
        }catch(Exception e){System.err.println("Rate alert polling failed.");}
    }
    private void sendEmail(Alert a,double value,String date)throws Exception {
        if(!emailConfigured())throw new IllegalStateException("Email not configured");
        Map<String,Object> user=JSONObjectUtils.parse(request("https://api.clerk.com/v1/users/"+a.clerk,env("CLERK_SECRET_KEY"),null,""));
        String email=null;Object addresses=user.get("email_addresses");
        if(addresses instanceof List<?> list)for(Object item:list)if(item instanceof Map<?,?> m && Objects.equals(m.get("id"),user.get("primary_email_address_id")) && m.get("verification") instanceof Map<?,?> v && "verified".equals(v.get("status"))) email=String.valueOf(m.get("email_address"));
        if(email==null||!email.contains("@"))throw new IllegalStateException("No verified primary email");
        request("https://api.resend.com/emails",env("RESEND_API_KEY"),Map.of("from",env("ALERT_FROM_EMAIL"),"to",List.of(email),"subject","CurrencyFlow rate alert","text","Your "+a.from+"/"+a.to+" target "+a.target+" was reached. Reference rate: "+value+" ("+date+"). Not a live tradable quote."),"currencyflow-alert/"+a.id);
    }
    String ai(long uid,String from,String to,int days)throws Exception {
        if(!aiConfigured())throw new IllegalStateException("AI is not configured");
        long now=System.currentTimeMillis();synchronized(aiCooldown){Long prev=aiCooldown.get(uid);if(prev!=null&&now-prev<60_000)throw new IllegalStateException("Wait 60 seconds before another AI request");aiCooldown.put(uid,now);}
        List<Map<String,Object>> p=chart(from,to,days);
        double first=((Number)p.get(0).get("rate")).doubleValue(),last=((Number)p.get(p.size()-1).get("rate")).doubleValue();
        double low=p.stream().mapToDouble(x->((Number)x.get("rate")).doubleValue()).min().orElseThrow(),high=p.stream().mapToDouble(x->((Number)x.get("rate")).doubleValue()).max().orElseThrow();
        String input="Summarize only these historical reference rates in 3 short sentences. Explain direction, range and limits. Do not predict or give trading advice. Pair "+from+"/"+to+", period "+p.get(0).get("date")+" to "+p.get(p.size()-1).get("date")+", first "+first+", last "+last+", low "+low+", high "+high+", percent change "+(100*(last-first)/first)+".";
        Map<String,Object> r=JSONObjectUtils.parse(request("https://api.openai.com/v1/responses",env("OPENAI_API_KEY"),Map.of("model",env("OPENAI_MODEL"),"input",input,"max_output_tokens",300,"store",false),""));
        StringBuilder text=new StringBuilder();if(r.get("output") instanceof List<?> output)for(Object item:output)if(item instanceof Map<?,?> m&&m.get("content") instanceof List<?> content)for(Object part:content)if(part instanceof Map<?,?> t&&"output_text".equals(t.get("type")))text.append(t.get("text"));
        if(text.isEmpty())throw new java.io.IOException("No AI text returned");return text.toString();
    }
}
