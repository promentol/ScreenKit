// Copyright (c) ScreenKit contributors. MIT.
package dev.screenkit.host;

import android.content.Context;

/**
 * Browsing the LAN for dev servers while the app is on screen: ScreenKit Go's,
 * implemented by {@code GoDiscovery} in runtime/dev/android, which only a Go
 * build (-Pscreenkit.go) compiles. Every other build has no implementation, and
 * {@link #create} answers null.
 */
interface LanDiscovery {
    void start();
    void stop();

    static LanDiscovery create(Context context) {
        if (!BuildConfig.SCREENKIT_GO) return null;
        try {
            return (LanDiscovery) Class.forName("dev.screenkit.host.GoDiscovery")
                    .getDeclaredConstructor(Context.class)
                    .newInstance(context);
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("a ScreenKit Go build without GoDiscovery", e);
        }
    }
}
