import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.ionic.starter',
  appName: 'DarkStore',
  webDir: 'www',
  plugins: {
    CapacitorHttp: {
      enabled: false // 🟢 CORREGIDO: Desactivamos la interceptación global para que no rompa Firebase
    }
  }
};

export default config;
