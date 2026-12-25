package com.iocl.outletreports;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.*;
import android.view.WindowManager;
import android.graphics.Color;
import org.json.JSONObject;
import javax.net.ssl.HttpsURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://iocl-digital-pump-manager.goyalaclasses.workers.dev";
    private static final String ENTRY = "file:///android_asset/index.html";
    private static final int SAVE = 201;
    private static final int MAX_RESPONSE = 25 * 1024 * 1024;
    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    private volatile String token;
    private WebView view;
    private byte[] pending;
    private String pendingId;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setStatusBarColor(Color.rgb(9,39,70));
        getWindow().setNavigationBarColor(Color.rgb(9,39,70));
        view = new WebView(this);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        WebView.setWebContentsDebuggingEnabled(false);
        view.addJavascriptInterface(new Bridge(), "ReportsNative");
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) { return true; }
        });
        setContentView(view);
        view.loadUrl(ENTRY);
    }

    @Override public void onBackPressed() {
        if (view == null) { super.onBackPressed(); return; }
        view.evaluateJavascript("typeof window.reportExperienceBack === 'function' && window.reportExperienceBack()", result -> {
            if (!"true".equals(result)) super.onBackPressed();
        });
    }

    private static String enc(String value) throws Exception { return URLEncoder.encode(value, "UTF-8").replace("+","%20"); }
    private static String id(JSONObject args) throws Exception {
        String value=args.getString("outletId");
        if (!value.matches("[A-Za-z0-9_.-]{1,150}") || value.equals(".") || value.equals("..")) throw new IOException("Invalid outlet.");
        return enc(value);
    }

    private void respond(String requestId, JSONObject result) {
        runOnUiThread(() -> {
            if (view != null && !isFinishing()) {
                view.evaluateJavascript("window.nativeResult("+JSONObject.quote(requestId)+","+JSONObject.quote(result.toString())+");", null);
            }
        });
    }

    private JSONObject error(String message, int status) {
        JSONObject o=new JSONObject();
        try { o.put("ok",false).put("message",message).put("status",status); } catch(Exception ignored){}
        return o;
    }

    private JSONObject ok(Object data) throws Exception {
        return new JSONObject().put("ok",true).put("data",data);
    }

    private JSONObject request(String action, JSONObject args) throws Exception {
        String path;
        String method="GET";
        JSONObject body=null;
        switch(action) {
            case "login":
                method="POST"; path="/api/v1/auth/login";
                body=new JSONObject().put("email",args.getString("email")).put("password",args.getString("password")).put("client","mobile-report-v1");
                token=null; break;
            case "catalog": path="/api/v1/mobile/outlets"; break;
            case "dsr": {
                String date=args.getString("date");
                if(!date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))throw new IOException("Invalid date.");
                path="/api/v1/mobile/outlets/"+id(args)+"/dsr?businessDate="+enc(date); break;
            }
            case "monthly": {
                String month=args.getString("month");
                if(!month.matches("[0-9]{4}-[0-9]{2}"))throw new IOException("Invalid month.");
                path="/api/v1/mobile/outlets/"+id(args)+"/monthly-operations?month="+enc(month);break;
            }
            case "payroll":
            case "regional-summary": {
                String month=args.getString("month");
                if(!month.matches("[0-9]{4}-[0-9]{2}"))throw new IOException("Invalid month.");
                path="/api/v1/mobile/outlets/"+id(args)+"/"+action+"?month="+enc(month);break;
            }
            case "coco-documentation":
            case "stock-reconciliation":
            case "financial-reconciliation": {
                String date=args.getString("date");
                if(!date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))throw new IOException("Invalid date.");
                path="/api/v1/mobile/outlets/"+id(args)+"/"+action+
                    (action.equals("coco-documentation")?"?reportDate=":"?businessDate=")+enc(date);break;
            }
            case "logout": method="POST";path="/api/v1/auth/logout";break;
            default: throw new IOException("Action unavailable in the report companion.");
        }
        String current=token;
        if (!action.equals("login") && current==null) {
            if(action.equals("logout"))return ok(JSONObject.NULL);
            return error("Session expired. Sign in again.",401);
        }
        HttpsURLConnection conn = (HttpsURLConnection)new URL(ORIGIN+path).openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(15000);conn.setReadTimeout(90000);
        conn.setRequestMethod(method);conn.setUseCaches(false);
        conn.setRequestProperty("Accept","application/json");
        conn.setRequestProperty("User-Agent","IOCL-Reports-Android/0.2");
        if(current!=null&&!action.equals("login"))conn.setRequestProperty("Authorization","Bearer "+current);
        try {
            if (body!=null) {
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type","application/json; charset=utf-8");
                byte[] data=body.toString().getBytes(StandardCharsets.UTF_8);
                try(OutputStream out=conn.getOutputStream()){out.write(data);}
            }
            int status=conn.getResponseCode();
            if (status==401 && current!=null && current.equals(token)) token=null;
            if (status>=300 && status<400) return error("Unexpected redirect. Contact your system administrator.",status);
            InputStream raw=status>=400?conn.getErrorStream():conn.getInputStream();
            if(raw==null)return error("Server unavailable. Try again later.",status);
            String response;
            try(InputStream in=raw; ByteArrayOutputStream out=new ByteArrayOutputStream()) {
                byte[] buf=new byte[8192];int n;
                while((n=in.read(buf))!=-1){
                    if(out.size()+n>MAX_RESPONSE)throw new IOException("Report exceeds the supported size.");
                    out.write(buf,0,n);
                }
                response=out.toString("UTF-8");
            }
            JSONObject json;
            try {json=new JSONObject(response);} catch(Exception ignored){return error("Server did not return a report response. Contact your administrator or check the approved network.",status);}
            if(status>=400||!json.optBoolean("success")) {
                JSONObject err=json.optJSONObject("error");
                return error(err==null?"Request failed. Try again.":err.optString("message","Request failed."),status);
            }
            if(action.equals("login")){
                String issued=json.getJSONObject("data").optString("token","");
                if(!issued.startsWith("mobile-report-v1-"))return error("Read-only mobile sign-in is not available on this server. Contact the administrator.",403);
                token=issued; // Never expose bearer credentials to the bundled UI.
                return ok(JSONObject.NULL);
            }
            return ok(json.opt("data")==null?JSONObject.NULL:json.get("data"));
        } finally {
            conn.disconnect();
            if(action.equals("logout"))token=null;
        }
    }

    final class Bridge {
        @JavascriptInterface public void request(String requestId, String action, String args) {
            pool.execute(()->{
                try{respond(requestId, MainActivity.this.request(action,new JSONObject(args)));}
                catch(Exception e){if(action.equals("logout"))token=null;respond(requestId,error("Unable to complete request. Check connectivity on an approved network and retry.",0));}
            });
        }

        @JavascriptInterface public void save(String requestId, String name, String mime, String encoded) {
            runOnUiThread(()->{
                if(pending!=null){respond(requestId,error("A save is already in progress.",0));return;}
                try{
                    if(token==null)throw new IOException("Please sign in again.");
                    if(!name.matches("[A-Za-z0-9_.-]{1,150}")||encoded.length()>56*1024*1024)throw new IOException("Invalid or oversized export.");
                    boolean pdf=mime.equals("application/pdf")&&name.endsWith(".pdf");
                    boolean excel=mime.equals("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")&&name.endsWith(".xlsx");
                    if(!pdf&&!excel)throw new IOException("Invalid report format.");
                    byte[] decoded=Base64.decode(encoded,Base64.NO_WRAP);
                    if(decoded.length<4 || (pdf && !(decoded[0]=='%'&&decoded[1]=='P'&&decoded[2]=='D'&&decoded[3]=='F')) || (excel&&!(decoded[0]=='P'&&decoded[1]=='K')))throw new IOException("Invalid export file.");
                    pending=decoded;pendingId=requestId;
                    Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_TITLE,name);
                    startActivityForResult(intent,SAVE);
                }catch(Exception e){pending=null;pendingId=null;respond(requestId,error("Could not open the save dialog.",0));}
            });
        }
    }

    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code!=SAVE||pending==null)return;
        byte[] bytes=pending;String requestId=pendingId;pending=null;pendingId=null;
        if(result!=RESULT_OK||data==null||data.getData()==null){respond(requestId,error("Save cancelled.",0));return;}
        Uri uri=data.getData();
        pool.execute(()->{
            try(OutputStream out=getContentResolver().openOutputStream(uri,"w")){
                if(out==null)throw new IOException("No writable destination.");
                out.write(bytes);out.flush();respond(requestId,ok(JSONObject.NULL));
            }catch(Exception e){respond(requestId,error("File could not be saved. Please choose another location.",0));}
        });
    }
    @Override protected void onDestroy(){
        token=null;pending=null;pool.shutdownNow();
        if(view!=null){view.removeJavascriptInterface("ReportsNative");view.destroy();view=null;}
        super.onDestroy();
    }
}
