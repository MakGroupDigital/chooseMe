package com.chooseme.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ChooseMeGoogleAuthPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
