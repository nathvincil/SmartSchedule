package com.getfasti.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(BackgroundUploadPlugin.class);
        registerPlugin(FastiPushBridgePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
