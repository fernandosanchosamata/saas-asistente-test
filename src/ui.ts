export function page(demo: boolean): string {
 return `<!doctype html><html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Gradia - Tu asistente de negocio</title><link rel="stylesheet" href="/assets/app.css"></head><body><div id="root" data-demo="${demo}"></div><script type="module" src="/assets/app.js"></script></body></html>`;
}
