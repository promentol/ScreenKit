// The development client: what `screenkit-host --window --dev <url>` runs in
// place of a package. It loads the app from the app's own `vite dev` server
// through Vite's ModuleRunner (Architecture.md 6.2-6.3), and Vite does the rest:
// the module graph, the transform, HMR.
//
// The server side is @screenkit/vite-plugin's dev.js; this speaks its routes:
//   GET  /@screenkit/client.json   the entry and the routes below
//   GET  /@screenkit/runner.js     the app's own vite/module-runner, as a script
//   POST /@screenkit/invoke        a runner request -- fetchModule above all
//   GET  /@screenkit/events        SSE: update, full-reload, error, custom
//   POST /@screenkit/send          what the runner sends back
//
// From the host (runtime/core/src/bindings/Dev.h), `__screenkit.dev`:
//   evaluate(source, url)   how a module runs -- no JS eval, no Function
//   restart()               a fresh runtime in the same window: a full reload
//   cached/cache/forget     a store that outlives this runtime
//
// A full reload is a restart, never a re-run in place: listeners, timers, GL
// objects and an app's singletons would all survive a re-run. What survives a
// restart is the module cache, so the next runtime asks the server for changed
// modules only (fetchModule with `cached: true`).
//
// Every failure is shown on screen and logged, and the client keeps waiting for
// the next change: a dev session ends when its window closes, never on an error.

(function () {
  'use strict';

  var dev = globalThis.__screenkit && globalThis.__screenkit.dev;
  if (!dev) throw new Error('dev-client.js runs only in a --dev host (no __screenkit.dev)');

  var SERVER = String(dev.serverUrl).replace(/\/+$/, '');
  var RETRY_MS = 2000;
  var CACHE_PREFIX = 'module:';
  var TAG = '[screenkit dev]';

  var errored = false;
  var overlay = null;
  var stats = { delivered: [], cached: 0 };

  function url(path) { return SERVER + path; }

  function getJson(path) {
    return fetch(url(path)).then(function (res) {
      if (!res.ok) throw new Error('GET ' + path + ': HTTP ' + res.status);
      return res.json();
    });
  }

  function postJson(path, body) {
    return fetch(url(path), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (res) {
      if (!res.ok) throw new Error('POST ' + path + ': HTTP ' + res.status);
      return res.json();
    });
  }

  // ---- the on-screen error -------------------------------------------------

  function describe(err) {
    if (!err) return 'unknown error';
    var text = String(err.message || err);
    if (err.loc && err.loc.file) text += '\n  at ' + err.loc.file + ':' + err.loc.line + ':' + err.loc.column;
    if (err.frame) text += '\n\n' + err.frame;
    // Hermes' stack repeats the message on its first line; the frames are the rest.
    var stack = err.stack ? String(err.stack) : '';
    var frames = stack.indexOf('\n') >= 0 ? stack.slice(stack.indexOf('\n') + 1) : '';
    // A transform error comes with the dev server's own Node stack: frames in
    // file:// URLs are the server's, never the app's.
    frames = frames.split('\n').filter(function (line) { return !/^\s*at .*\(?file:\/\//.test(line); }).join('\n');
    if (frames) text += '\n' + frames;
    return text;
  }

  // The report is drawn on a 2D canvas -- that is where text is -- and shown
  // through WebGL, as an app shows canvas text: a 2D canvas is a scratch
  // surface here, and only GL reaches the screen.
  function paintReport(ctx, w, h, title, detail, footer) {
    ctx.fillStyle = '#2b0b0e';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#ff5c63';
    ctx.fillRect(0, 0, 8, h);
    var size = Math.max(14, Math.round(h / 40));
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold ' + Math.round(size * 1.4) + 'px sans-serif';
    ctx.fillText(title, size * 2, size * 3);
    ctx.font = size + 'px monospace';
    ctx.fillStyle = '#ffd7d9';
    var lines = String(detail).split('\n');
    var max = Math.max(20, Math.floor((w - size * 4) / (size * 0.6)));
    var y = size * 5.5;
    for (var i = 0; i < lines.length && y < h - size * 3; i++) {
      var line = lines[i];
      do {
        ctx.fillText(line.slice(0, max), size * 2, y);
        line = line.slice(max);
        y += size * 1.4;
      } while (line.length && y < h - size * 3);
    }
    ctx.fillStyle = '#a3a3a3';
    ctx.fillText(footer, size * 2, h - size * 1.5);
  }

  function showOverlay(title, detail, footer) {
    try {
      var w = window.innerWidth || 1280;
      var h = window.innerHeight || 720;
      if (!overlay) {
        var canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.style.position = 'fixed';
        canvas.style.left = '0px';
        canvas.style.top = '0px';
        canvas.style.width = w + 'px';
        canvas.style.height = h + 'px';
        canvas.style.zIndex = '2147483647';
        document.body.appendChild(canvas);
        var gl = canvas.getContext('webgl');
        var shader = function (type, source) {
          var s = gl.createShader(type);
          gl.shaderSource(s, source);
          gl.compileShader(s);
          return s;
        };
        var program = gl.createProgram();
        gl.attachShader(program, shader(gl.VERTEX_SHADER,
          'attribute vec2 p; varying vec2 uv; void main() { uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }'));
        gl.attachShader(program, shader(gl.FRAGMENT_SHADER,
          'precision mediump float; varying vec2 uv; uniform sampler2D t; void main() { gl_FragColor = texture2D(t, uv); }'));
        gl.linkProgram(program);
        var buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        var texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        var text = document.createElement('canvas');
        overlay = { gl: gl, program: program, buffer: buffer, texture: texture, text: text };
      }
      overlay.text.width = w;
      overlay.text.height = h;
      paintReport(overlay.text.getContext('2d'), w, h, title, detail,
                  footer || 'Save a fix to reload.  Cmd+R reloads now.');
      var o = overlay;
      requestAnimationFrame(function () {
        var gl = o.gl;
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.useProgram(o.program);
        gl.bindTexture(gl.TEXTURE_2D, o.texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, o.text);
        gl.bindBuffer(gl.ARRAY_BUFFER, o.buffer);
        var at = gl.getAttribLocation(o.program, 'p');
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      });
    } catch (e) {
      // The overlay is a convenience; the log line is the report.
      console.warn(TAG + ' could not draw the error screen: ' + (e && e.message));
    }
  }

  function fail(title, err) {
    errored = true;
    var detail = describe(err);
    console.error(TAG + ' ' + title + '\n' + detail);
    showOverlay(title, detail);
  }

  // ---- the module runner --------------------------------------------------

  function makeEvaluator(R) {
    var keys = [R.ssrModuleExportsKey, R.ssrImportMetaKey, R.ssrImportKey, R.ssrDynamicImportKey,
                R.ssrExportAllKey, R.ssrExportNameKey];
    return {
      // One line goes before the module's code: the wrapper's head.
      startOffset: 1,
      runInlinedModule: function (context, code, module) {
        var fn = dev.evaluate('(async function (' + keys.join(', ') + ') {"use strict";\n' + code + '\n})',
                              url(module.url || module.id));
        var args = [];
        for (var i = 0; i < keys.length; i++) args.push(context[keys[i]]);
        return fn.apply(undefined, args).then(function () {
          Object.seal(context[R.ssrModuleExportsKey]);
        });
      },
      runExternalModule: function (file) {
        return Promise.reject(new Error(
          'cannot load ' + file + ' as an external module: everything must go through Vite ' +
          '(the screenkit environment sets resolve.noExternal)'));
      }
    };
  }

  // fetchModule through the host's cache. Within one runtime the runner keeps
  // its own and asks with `cached: true` itself; this steps in only where it has
  // nothing -- the first fetch of each module after a restart -- and asks the
  // server whether the copy the host kept is still current. `{ cache: true }`
  // means it is, and the kept copy is what the runner gets.
  function invoke(payload) {
    var call = payload && payload.data;
    var fetching = call && call.name === 'fetchModule' && call.data && typeof call.data[0] === 'string';
    var given = (fetching && call.data[2]) || {};
    var key = fetching ? CACHE_PREFIX + call.data[0] : null;
    var kept = fetching && !given.cached ? dev.cached(key) : undefined;
    if (kept !== undefined) {
      var options = {};
      for (var k in given) options[k] = given[k];
      options.cached = true;
      call.data[2] = options;
    }
    return postJson('/@screenkit/invoke', payload).then(function (answer) {
      if (!fetching || !answer || !answer.result) return answer;
      if (answer.result.cache) {
        if (kept === undefined) return answer; // the runner's own cache hit
        stats.cached++;
        var result = JSON.parse(kept);
        // The runner has never seen this module: nothing of its to invalidate.
        result.invalidate = false;
        return { result: result };
      }
      if (typeof answer.result.code === 'string') {
        dev.cache(key, JSON.stringify(answer.result));
        stats.delivered.push(answer.result.url || call.data[0]);
      }
      return answer;
    });
  }

  function makeTransport() {
    var source = null;
    var opened = false;
    return {
      timeout: 120000,
      connect: function (handlers) {
        source = new EventSource(url('/@screenkit/events'));
        source.onopen = function () {
          // A reconnect is a new server -- `vite dev` restarted -- with a module
          // graph that knows nothing of this runtime.
          if (opened) return dev.restart();
          opened = true;
        };
        source.onmessage = function (event) {
          var payload;
          try {
            payload = JSON.parse(event.data);
          } catch (e) {
            return;
          }
          if (payload.type === 'full-reload') return dev.restart();
          // After a failed load nothing is in place to update: any change starts over.
          if (errored && payload.type === 'update') return dev.restart();
          if (payload.type === 'error') return fail('Vite could not transform the app', payload.err);
          if (payload.type === 'update') {
            for (var i = 0; i < payload.updates.length; i++) console.log(TAG + ' hot update ' + payload.updates[i].path);
          }
          handlers.onMessage(payload);
        };
        source.onerror = function () {
          if (opened) console.warn(TAG + ' lost the dev server at ' + SERVER + '; reconnecting');
        };
      },
      disconnect: function () {
        if (source) source.close();
        source = null;
      },
      send: function (payload) {
        return postJson('/@screenkit/send', payload).then(function () {});
      },
      invoke: invoke
    };
  }

  function run(info) {
    var R = globalThis.__screenkitModuleRunner;
    var runner = new R.ModuleRunner({
      transport: makeTransport(),
      sourcemapInterceptor: false,
      hmr: {
        logger: {
          debug: function () {},
          error: function (err) { console.error(TAG + ' ' + describe(err)); }
        }
      }
    }, makeEvaluator(R));
    var started = Date.now();
    return runner.import(info.entry).then(function () {
      console.log(TAG + ' ' + info.entry + ' running in ' + (Date.now() - started) + ' ms: ' +
                  stats.delivered.length + ' module(s) from the server, ' + stats.cached + ' from cache');
      // After a restart, name what changed; a first load names nothing.
      for (var i = 0; i < stats.delivered.length && stats.cached > 0; i++) {
        console.log(TAG + '   delivered ' + stats.delivered[i]);
      }
    }, function (err) {
      fail('The app failed to load', err);
    });
  }

  function loadRunner(info) {
    return fetch(url(info.runner)).then(function (res) {
      if (!res.ok) throw new Error('GET ' + info.runner + ': HTTP ' + res.status);
      return res.text();
    }).then(function (source) {
      dev.evaluate(source, url(info.runner));
    });
  }

  function start(attempt) {
    getJson('/@screenkit/client.json').then(function (info) {
      // Waited for the server: start clean rather than under the waiting screen.
      if (attempt > 0) return dev.restart();
      return loadRunner(info).then(function () {
        return run(info);
      }, function (err) {
        fail('Could not load Vite\'s module runner', err);
      });
    }, function (err) {
      // Only an unreachable server is waited for; anything else was reported above.
      if (attempt === 0) console.warn(TAG + ' waiting for the dev server at ' + SERVER + ': ' + (err && err.message));
      showOverlay('Waiting for the dev server', SERVER + '\n\n' + describe(err) +
                  '\n\nIs `screenkit dev` (or `vite dev`) running, and is this the address it printed?',
                  'Retrying every ' + RETRY_MS / 1000 + ' s.');
      setTimeout(function () { start(attempt + 1); }, RETRY_MS);
    });
  }

  console.log(TAG + ' ' + SERVER);
  start(0);
})();
