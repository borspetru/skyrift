// Reports which GPU the test browser (and so, normally, the game) is running on.
import { launch } from './browser.mjs';
const browser = await launch({ width: 640, height: 360 });
const page = await browser.newPage();
const info = await page.evaluate(() => {
  const out = {};
  for (const powerPreference of ['default', 'high-performance']) {
    const gl = document.createElement('canvas').getContext('webgl2', { powerPreference });
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    out[powerPreference] = gl ? {
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      halfFloat: !!gl.getExtension('EXT_color_buffer_float'),
      timer: !!gl.getExtension('EXT_disjoint_timer_query_webgl2'),
      maxTex: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    } : null;
  }
  return out;
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
