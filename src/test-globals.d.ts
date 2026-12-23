declare module 'vitest' {
  interface ProvidedContext {
    // Set by .vite/global-setup-mongo-run-folder.js.
    mongoRunFolder: string
  }
}

export {}
