import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.virta7.app',
  appName: 'Virta Go',
  webDir: 'dist',
  // Serves the app itself over http://localhost instead of https://localhost, so it can call
  // the plain-http dev backend without tripping the WebView's mixed-content block. Once the
  // backend is deployed behind HTTPS, this can go back to the default ('https').
  server: {
    androidScheme: 'http',
  },
  plugins: {
    SocialLogin: {
      // Only Google is used. The others stay out of the app, above all Facebook,
      // whose code collects data and doesn't belong in an app for children.
      providers: { google: true, facebook: false, apple: false, twitter: false },
    },
  },
};

export default config;
