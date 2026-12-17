import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
 plugins:[react()],
 build:{outDir:'dist/frontend',emptyOutDir:true,
  rollupOptions:{input:'frontend/main.tsx',output:{entryFileNames:'assets/app.js',chunkFileNames:'assets/[name]-[hash].js',assetFileNames:asset=>asset.names?.some(name=>name.endsWith('.css'))?'assets/app.css':'assets/[name]-[hash][extname]'}},
 },
});
