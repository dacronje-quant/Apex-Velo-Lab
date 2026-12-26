package com.apexvelo.lab;

import android.os.Bundle;
import com.apexvelo.lab.home.AppLinks;
import com.apexvelo.lab.plugins.HealthConnectPlugin;
import com.apexvelo.lab.plugins.ApexHomePlugin;
import com.apexvelo.lab.plugins.ApexImportPlugin;
import com.apexvelo.lab.plugins.ApexRidePlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        setIntent(AppLinks.withoutRepeat(getIntent(), savedInstanceState != null));
        // The app's own plugins are registered before the bridge starts in super.onCreate.
        registerPlugin(ApexHomePlugin.class);
        registerPlugin(ApexImportPlugin.class);
        registerPlugin(ApexRidePlugin.class);
        registerPlugin(HealthConnectPlugin.class);
        super.onCreate(savedInstanceState);
        AppLinks.publishShortcuts(this);
    }
}
