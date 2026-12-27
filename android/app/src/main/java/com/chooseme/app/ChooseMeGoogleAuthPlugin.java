package com.chooseme.app;

import android.app.Activity;
import android.os.CancellationSignal;
import androidx.core.content.ContextCompat;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

@CapacitorPlugin(name = "ChooseMeGoogleAuth")
public final class ChooseMeGoogleAuthPlugin extends Plugin {
    // All active-attempt state is accessed on the Android main thread.
    private CancellationSignal active;

    @PluginMethod
    public void getIdToken(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            call.reject("Google indisponible : écran fermé.", "ACTIVITY_UNAVAILABLE");
            return;
        }
        activity.runOnUiThread(() -> startOnMain(activity, call));
    }

    private void startOnMain(Activity activity, PluginCall call) {
        if (activity.isFinishing() || activity.isDestroyed()) {
            call.reject("Google indisponible : écran fermé.", "ACTIVITY_UNAVAILABLE");
            return;
        }
        if (active != null) {
            call.reject("Une connexion Google est déjà en cours.", "IN_PROGRESS");
            return;
        }

        // Only the native resource supplied by official Google Services config.
        // Never accept an arbitrary client id from Javascript.
        int resource = activity.getResources().getIdentifier(
            "default_web_client_id", "string", activity.getPackageName());
        if (resource == 0) {
            call.reject("Connexion Google Android non configurée.", "NOT_CONFIGURED");
            return;
        }
        String clientId = activity.getString(resource).trim();
        if (!clientId.endsWith(".apps.googleusercontent.com")) {
            call.reject("Connexion Google Android non configurée.", "NOT_CONFIGURED");
            return;
        }

        CancellationSignal signal = new CancellationSignal();
        active = signal;
        try {
            GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(new GetSignInWithGoogleOption.Builder(clientId).build())
                .build();
            CredentialManager.create(activity).getCredentialAsync(
                activity, request, signal, ContextCompat.getMainExecutor(activity),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse result) {
                        if (active != signal || signal.isCanceled()) return;
                        active = null;
                        if (activity.isFinishing() || activity.isDestroyed()) return;
                        try {
                            Credential credential = result.getCredential();
                            String type = credential.getType();
                            if (!(credential instanceof CustomCredential) ||
                                !(GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(type) ||
                                  GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_SIWG_CREDENTIAL.equals(type))) {
                                call.reject("Réponse Google non reconnue.", "INVALID_CREDENTIAL");
                                return;
                            }
                            String idToken = GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken();
                            if (idToken == null || idToken.isEmpty()) {
                                call.reject("Réponse Google incomplète.", "INVALID_CREDENTIAL");
                                return;
                            }
                            // Return the ID token only; Firebase JS validates/exchanges it.
                            // No access token, logging, persistence, or native separate session.
                            JSObject response = new JSObject();
                            response.put("idToken", idToken);
                            call.resolve(response);
                        } catch (Exception ignored) {
                            call.reject("Réponse Google non reconnue.", "INVALID_CREDENTIAL");
                        }
                    }
                    @Override
                    public void onError(GetCredentialException error) {
                        if (active != signal || signal.isCanceled()) return;
                        active = null;
                        if (activity.isFinishing() || activity.isDestroyed()) return;
                        if (error instanceof GetCredentialCancellationException) {
                            call.reject("Connexion Google annulée.", "CANCELED");
                        } else if (error instanceof NoCredentialException) {
                            call.reject("Aucun compte Google disponible sur cet appareil.", "NO_CREDENTIAL");
                        } else {
                            call.reject("La connexion Google Android a échoué.", "GOOGLE_AUTH_FAILED");
                        }
                    }
                });
        } catch (Exception ignored) {
            active = null;
            call.reject("La connexion Google Android a échoué.", "GOOGLE_AUTH_FAILED");
        }
    }

    @Override
    protected void handleOnDestroy() {
        CancellationSignal signal = active;
        active = null;
        if (signal != null) signal.cancel();
        super.handleOnDestroy();
    }
}
