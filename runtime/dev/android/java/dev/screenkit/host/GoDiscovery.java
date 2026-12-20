// Copyright (c) ScreenKit contributors. MIT.
package dev.screenkit.host;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.util.Log;

import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Map;

/**
 * ScreenKit Go's LAN browser on Android: `_screenkit._tcp` dev servers, which
 * {@code @screenkit/vite-plugin} advertises while {@code vite dev} runs, found
 * with NsdManager and handed to the native side (runtime/dev/android/DiscoveryJni.cpp,
 * {@code nativeFound}/{@code nativeLost}), where the launcher reads them.
 *
 * Created by {@link LanDiscovery#create}, by name: the activity in the main
 * source set never names this class, so a build without it still compiles.
 *
 * Only started in a ScreenKit Go build. NsdManager resolves one service at a
 * time before Android 14 (a second resolve fails with FAILURE_ALREADY_ACTIVE),
 * so resolves are queued and run one after another.
 */
final class GoDiscovery implements LanDiscovery {
    private static final String TAG = "ScreenKitGo";
    private static final String SERVICE_TYPE = "_screenkit._tcp.";

    private final NsdManager nsd;
    private final ArrayDeque<NsdServiceInfo> pending = new ArrayDeque<>();
    private boolean resolving = false;
    private NsdManager.DiscoveryListener listener;

    public GoDiscovery(Context context) {
        nsd = (NsdManager) context.getSystemService(Context.NSD_SERVICE);
    }

    @Override public synchronized void start() {
        if (listener != null || nsd == null) return;
        listener = new NsdManager.DiscoveryListener() {
            @Override public void onStartDiscoveryFailed(String type, int error) {
                Log.w(TAG, "cannot browse for dev servers: NSD error " + error);
            }
            @Override public void onStopDiscoveryFailed(String type, int error) {}
            @Override public void onDiscoveryStarted(String type) {
                Log.i(TAG, "browsing for " + type);
            }
            @Override public void onDiscoveryStopped(String type) {}
            @Override public void onServiceFound(NsdServiceInfo service) {
                enqueue(service);
            }
            @Override public void onServiceLost(NsdServiceInfo service) {
                nativeLost(service.getServiceName());
            }
        };
        nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener);
    }

    @Override public synchronized void stop() {
        if (listener == null) return;
        try {
            nsd.stopServiceDiscovery(listener);
        } catch (IllegalArgumentException ignored) {
            // Never started: nothing to stop.
        }
        listener = null;
        pending.clear();
    }

    private synchronized void enqueue(NsdServiceInfo service) {
        pending.add(service);
        resolveNext();
    }

    @SuppressWarnings("deprecation") // resolveService: the one API on every Android version the APK supports
    private synchronized void resolveNext() {
        if (resolving || pending.isEmpty() || listener == null) return;
        resolving = true;
        nsd.resolveService(pending.poll(), new NsdManager.ResolveListener() {
            @Override public void onResolveFailed(NsdServiceInfo service, int error) {
                Log.w(TAG, "could not resolve " + service.getServiceName() + ": NSD error " + error);
                done();
            }
            @Override public void onServiceResolved(NsdServiceInfo service) {
                report(service);
                done();
            }
        });
    }

    private synchronized void done() {
        resolving = false;
        resolveNext();
    }

    private static void report(NsdServiceInfo service) {
        Map<String, byte[]> attributes = service.getAttributes();
        String[] keys = attributes.keySet().toArray(new String[0]);
        String[] values = new String[keys.length];
        for (int i = 0; i < keys.length; i++) {
            byte[] value = attributes.get(keys[i]);
            values[i] = value == null ? "" : new String(value, StandardCharsets.UTF_8);
        }
        InetAddress address = service.getHost();
        String host = address != null ? address.getHostAddress() : "";
        nativeFound(service.getServiceName(), host, service.getPort(), keys, values);
    }

    private static native void nativeFound(String name, String host, int port, String[] keys, String[] values);
    private static native void nativeLost(String name);
}
