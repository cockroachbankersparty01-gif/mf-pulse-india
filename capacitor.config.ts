import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.personal.mfpulse',
  appName: 'MF Nivesh Mitra',
  webDir: 'dist',
  // WebView background while the bundle loads – matches the status bar and splash.
  backgroundColor: '#1A1C20',
  server: {
    // Serve the app from https://localhost so every request it makes is a secure-context HTTPS request.
    androidScheme: 'https'
  },
  android: {
    allowMixedContent: false
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'DARK',
      backgroundColor: '#1A1C20'
    },
    // Routes fetch() through Android's native HTTP stack, so calls to https://api.mfapi.in are not blocked by WebView CORS.
    CapacitorHttp: {
      enabled: true
    }
  }
};

export default config;
