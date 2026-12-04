package com.movieshare.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** Movie Share TV: browse the PC's movie folders and play the chosen movie in VLC. */
public class MainActivity extends Activity {
    static final String VLC = "org.videolan.vlc";
    static final int BG = 0xFF0F1115, CARD = 0xFF1A1D24, BLUE = 0xFF3B82F6, MUTED = 0xFF9AA3B5;

    static class Movie {
        String id, name, folder; long size; List<String> subIds = new ArrayList<String>();
    }
    static class Node {
        String name; Node parent;
        Map<String, Node> folders = new LinkedHashMap<String, Node>();
        List<Movie> movies = new ArrayList<Movie>();
        int count() { int n = movies.size(); for (Node c : folders.values()) n += c.count(); return n; }
        String path() { return parent == null ? "Movies" : parent.path() + "  ›  " + name; }
    }
    static class Action { String label, key; Action(String l, String k) { label = l; key = k; } }

    SharedPreferences prefs;
    Handler ui = new Handler(Looper.getMainLooper());
    LinearLayout root;
    String base;           // e.g. http://192.168.1.5:8080/abc123/
    Node tree, current;
    boolean inBrowser = false;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        prefs = getSharedPreferences("ms", MODE_PRIVATE);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG);
        root.setPadding(dp(48), dp(28), dp(48), dp(20));
        setContentView(root);
        base = prefs.getString("base", null);
        if (base == null) showConnect(null); else { showMessage("Connecting to your PC…"); loadLibrary(true); }
    }

    // ---------- helpers ----------
    int dp(int v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }
    TextView tv(String t, int sp, int color) {
        TextView x = new TextView(this); x.setText(t); x.setTextColor(color); x.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp); return x;
    }
    void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_LONG).show(); }
    static String fmt(long n) { return n >= 1000000000L ? String.format("%.2f GB", n / 1e9) : n >= 1000000L ? String.format("%.0f MB", n / 1e6) : (Math.max(1, n / 1000)) + " KB"; }

    static String[] http(String url, int timeout) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(timeout); c.setReadTimeout(Math.max(timeout, 1500));
            int code = c.getResponseCode();
            InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            if (in != null) { byte[] buf = new byte[8192]; int n; while ((n = in.read(buf)) > 0) o.write(buf, 0, n); in.close(); }
            return new String[]{String.valueOf(code), o.toString("UTF-8")};
        } catch (Exception e) { return null; }
        finally { if (c != null) c.disconnect(); }
    }

    // ---------- screens ----------
    void showMessage(String msg) {
        inBrowser = false; root.removeAllViews();
        TextView t = tv(msg, 28, Color.WHITE); t.setGravity(Gravity.CENTER);
        root.addView(t, new LinearLayout.LayoutParams(-1, -1));
    }

    void showConnect(String note) {
        inBrowser = false; root.removeAllViews();
        root.addView(tv("🎬  Movie Share TV", 34, Color.WHITE));
        TextView help = tv("Open the Movie Share app on your PC and find the 6-digit code under “Android TV app”. Enter it here (same Wi-Fi / network).", 20, MUTED);
        help.setPadding(0, dp(12), 0, dp(20)); root.addView(help);

        final EditText code = new EditText(this);
        code.setHint("6-digit code"); code.setInputType(InputType.TYPE_CLASS_NUMBER);
        code.setTextSize(TypedValue.COMPLEX_UNIT_SP, 32); code.setTextColor(Color.WHITE); code.setHintTextColor(0xFF667085);
        code.setSingleLine(true); code.setImeOptions(EditorInfo.IME_ACTION_NEXT);
        root.addView(code, new LinearLayout.LayoutParams(dp(420), -2));

        final EditText addr = new EditText(this);
        addr.setHint("PC address (optional) e.g. 192.168.1.5:8080");
        addr.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20); addr.setTextColor(Color.WHITE); addr.setHintTextColor(0xFF667085);
        addr.setSingleLine(true); addr.setImeOptions(EditorInfo.IME_ACTION_DONE);
        LinearLayout.LayoutParams ap = new LinearLayout.LayoutParams(dp(520), -2); ap.topMargin = dp(10);
        root.addView(addr, ap);

        final TextView status = tv(note == null ? "" : note, 20, 0xFFFBBF24);
        status.setPadding(0, dp(14), 0, dp(14)); root.addView(status);

        final Button go = new Button(this);
        go.setText("Connect"); go.setTextSize(TypedValue.COMPLEX_UNIT_SP, 24);
        root.addView(go, new LinearLayout.LayoutParams(dp(300), -2));
        final View.OnClickListener doConnect = new View.OnClickListener() {
            public void onClick(View v) { connect(code.getText().toString().trim(), addr.getText().toString().trim(), status, go); }
        };
        go.setOnClickListener(doConnect);
        addr.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            public boolean onEditorAction(TextView v, int a, KeyEvent e) { doConnect.onClick(go); return true; }
        });
        code.requestFocus();
    }

    // ---------- connecting / pairing ----------
    void connect(final String code, final String addr, final TextView status, final Button go) {
        if (!code.matches("\\d{6}")) { status.setText("Enter the 6-digit code shown on your PC."); return; }
        go.setEnabled(false);
        new Thread(new Runnable() { public void run() {
            List<String> hosts = new ArrayList<String>();
            if (addr.length() > 0) {
                String a = addr.replaceFirst("^https?://", "");
                hosts.add(a.contains(":") ? a : a + ":8080");
            } else {
                post(status, "Searching your network for the PC…");
                hosts = scan(status);
            }
            if (hosts.isEmpty()) { fail(status, go, "PC not found. Is the Movie Share app running on the PC, on the same network? You can also type the PC address above."); return; }
            for (final String h : hosts) {
                String[] r = http("http://" + h + "/pair?code=" + code, 2000);
                if (r == null) continue;
                if (r[0].equals("200")) {
                    try {
                        String path = new JSONObject(r[1]).getString("path");
                        base = "http://" + h + path;
                        prefs.edit().putString("base", base).apply();
                        ui.post(new Runnable() { public void run() { showMessage("Connected! Loading movies…"); loadLibrary(false); } });
                        return;
                    } catch (Exception e) { /* try next */ }
                } else if (r[0].equals("429")) { fail(status, go, "Too many wrong codes. Wait a minute and try again."); return; }
                else if (r[0].equals("403")) { fail(status, go, "Wrong code. Check the code on your PC and try again."); return; }
            }
            fail(status, go, "Couldn't connect. Check the code and address.");
        }}).start();
    }
    void post(final TextView t, final String s) { ui.post(new Runnable() { public void run() { t.setText(s); } }); }
    void fail(final TextView t, final Button go, final String s) { ui.post(new Runnable() { public void run() { t.setText(s); go.setEnabled(true); } }); }

    List<String> scan(TextView status) {
        final List<String> found = Collections.synchronizedList(new ArrayList<String>());
        List<String> prefixes = new ArrayList<String>();
        try {
            for (Enumeration<NetworkInterface> e = NetworkInterface.getNetworkInterfaces(); e.hasMoreElements();) {
                NetworkInterface ni = e.nextElement();
                for (Enumeration<InetAddress> a = ni.getInetAddresses(); a.hasMoreElements();) {
                    InetAddress ia = a.nextElement();
                    if (ia instanceof Inet4Address && ia.isSiteLocalAddress()) {
                        String ip = ia.getHostAddress(); String p = ip.substring(0, ip.lastIndexOf('.') + 1);
                        if (!prefixes.contains(p)) prefixes.add(p);
                    }
                }
            }
        } catch (Exception ignored) { }
        ExecutorService pool = Executors.newFixedThreadPool(64);
        List<Future<?>> fs = new ArrayList<Future<?>>();
        for (final String p : prefixes) for (int i = 1; i < 255; i++) for (int port = 8080; port <= 8084; port++) {
            final String host = p + i + ":" + port;
            fs.add(pool.submit(new Runnable() { public void run() {
                String[] r = http("http://" + host + "/hello", 350);
                if (r != null && r[0].equals("200") && r[1].contains("movieshare")) found.add(host);
            }}));
        }
        for (Future<?> f : fs) { try { f.get(); } catch (Exception ignored) { } }
        pool.shutdownNow();
        return new ArrayList<String>(found);
    }

    // ---------- library ----------
    void loadLibrary(final boolean saved) {
        new Thread(new Runnable() { public void run() {
            final String[] r = http(base + "library?refresh=1", 4000);
            ui.post(new Runnable() { public void run() {
                if (r == null || !r[0].equals("200")) { showConnect(saved ? "Can't reach your PC. Is the app running? Enter the code to reconnect." : "Couldn't load movies."); return; }
                try { tree = parse(new JSONArray(r[1])); current = tree; showBrowser(); }
                catch (Exception e) { showConnect("Unexpected reply from PC."); }
            }});
        }}).start();
    }

    Node parse(JSONArray arr) throws Exception {
        Node rootNode = new Node(); rootNode.name = "Movies";
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.getJSONObject(i);
            Movie m = new Movie(); m.id = o.getString("id"); m.name = o.getString("name"); m.size = o.optLong("size");
            m.folder = o.optString("folder", "");
            JSONArray subs = o.optJSONArray("subs");
            if (subs != null) for (int k = 0; k < subs.length(); k++) m.subIds.add(subs.getJSONObject(k).getString("id"));
            Node n = rootNode;
            if (m.folder.length() > 0) for (String part : m.folder.split(" / ")) {
                Node c = n.folders.get(part);
                if (c == null) { c = new Node(); c.name = part; c.parent = n; n.folders.put(part, c); }
                n = c;
            }
            n.movies.add(m);
        }
        return rootNode;
    }

    // ---------- browser ----------
    void showBrowser() {
        inBrowser = true; root.removeAllViews();
        root.addView(tv(current.path(), 30, Color.WHITE));
        TextView hint = tv("OK = open   •   BACK = go up", 16, MUTED); hint.setPadding(0, dp(4), 0, dp(14)); root.addView(hint);

        final List<Object> items = new ArrayList<Object>();
        items.addAll(current.folders.values());
        items.addAll(current.movies);
        if (current == tree) { items.add(new Action("↻  Refresh", "refresh")); items.add(new Action("⚙  Settings", "settings")); }

        ListView lv = new ListView(this);
        lv.setSelector(new ColorDrawable(0x883B82F6));
        lv.setDivider(new ColorDrawable(0xFF262B36)); lv.setDividerHeight(1);
        lv.setAdapter(new ArrayAdapter<Object>(this, 0, items) {
            @Override public View getView(int pos, View cv, ViewGroup parent) {
                TextView t = cv instanceof TextView ? (TextView) cv : new TextView(MainActivity.this);
                Object o = items.get(pos);
                t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26); t.setPadding(dp(20), dp(16), dp(20), dp(16)); t.setTextColor(Color.WHITE);
                if (o instanceof Node) { Node n = (Node) o; t.setText("📁  " + n.name + "     (" + n.count() + ")"); }
                else if (o instanceof Movie) { Movie m = (Movie) o; t.setText("🎞  " + m.name + "     " + fmt(m.size)); }
                else t.setText(((Action) o).label);
                return t;
            }
        });
        lv.setOnItemClickListener(new AdapterView.OnItemClickListener() {
            public void onItemClick(AdapterView<?> p, View v, int pos, long id) {
                Object o = items.get(pos);
                if (o instanceof Node) { current = (Node) o; showBrowser(); }
                else if (o instanceof Movie) showMovie((Movie) o);
                else if (((Action) o).key.equals("refresh")) { showMessage("Refreshing…"); loadLibrary(true); }
                else showSettings();
            }
        });
        if (items.isEmpty()) {
            TextView e = tv("Nothing here yet. Choose your movies folder in the PC app, then refresh.", 22, MUTED);
            root.addView(e);
        }
        root.addView(lv, new LinearLayout.LayoutParams(-1, 0, 1f));
        lv.requestFocus();
    }

    // ---------- movie page with Play button ----------
    void showMovie(final Movie m) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL); box.setBackgroundColor(CARD); box.setPadding(dp(32), dp(24), dp(32), dp(24));
        box.addView(tv(m.name, 26, Color.WHITE));
        TextView info = tv(fmt(m.size) + (m.subIds.isEmpty() ? "" : "   •   subtitles found"), 18, MUTED);
        info.setPadding(0, dp(6), 0, dp(18)); box.addView(info);

        final AlertDialog[] dlg = new AlertDialog[1];
        Button play = new Button(this); play.setText("▶   Play"); play.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26);
        play.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { dlg[0].dismiss(); play(m); } });
        box.addView(play, new LinearLayout.LayoutParams(-1, -2));

        final Button pl = new Button(this); pl.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        pl.setText(playerLabel());
        pl.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { togglePlayer(); pl.setText(playerLabel()); } });
        box.addView(pl, new LinearLayout.LayoutParams(-1, -2));

        dlg[0] = new AlertDialog.Builder(this).setView(box).create();
        dlg[0].show();
        play.requestFocus();
    }
    boolean vlcDefault() { return prefs.getString("player", "vlc").equals("vlc"); }
    String playerLabel() { return "Player:  " + (vlcDefault() ? "VLC (default)" : "Ask every time") + "   — press OK to change"; }
    void togglePlayer() { prefs.edit().putString("player", vlcDefault() ? "ask" : "vlc").apply(); }

    void play(Movie m) {
        Uri uri = Uri.parse(base + "file/" + m.id + "/" + Uri.encode(m.name) + "?play=1");
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndTypeAndNormalize(uri, "video/*");
        i.putExtra("title", m.name);
        if (!m.subIds.isEmpty()) i.putExtra("subtitles_location", base + "sub/" + m.subIds.get(0));
        if (vlcDefault()) {
            try { Intent v = new Intent(i); v.setPackage(VLC); startActivity(v); return; }
            catch (ActivityNotFoundException e) { toast("VLC isn't installed on this TV. Install “VLC for Android” from the Play Store. Opening other players for now…"); }
        }
        try { startActivity(Intent.createChooser(i, "Play with")); }
        catch (ActivityNotFoundException e) { toast("No video player installed. Install VLC from the Play Store."); }
    }

    // ---------- settings ----------
    void showSettings() {
        final String[] opts = {"Default player:  " + (vlcDefault() ? "VLC  (tap to switch to “Ask every time”)" : "Ask every time  (tap to use VLC)"), "Change PC / re-pair", "Close"};
        new AlertDialog.Builder(this).setTitle("Settings").setItems(opts, new DialogInterface.OnClickListener() {
            public void onClick(DialogInterface d, int which) {
                if (which == 0) { togglePlayer(); showSettings(); }
                else if (which == 1) { prefs.edit().remove("base").apply(); base = null; showConnect(null); }
            }
        }).show();
    }

    @Override public boolean onKeyDown(int code, KeyEvent e) {
        if (code == KeyEvent.KEYCODE_BACK && inBrowser && current != null && current.parent != null) {
            current = current.parent; showBrowser(); return true;
        }
        if (code == KeyEvent.KEYCODE_MENU && inBrowser) { showSettings(); return true; }
        return super.onKeyDown(code, e);
    }
}
