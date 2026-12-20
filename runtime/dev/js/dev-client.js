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
// From the host (runtime/dev/include/screenkit/dev/DevBindings.h), `__screenkit.dev`:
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

  // A panel: a WebGL canvas layer at a CSS rect, over the app, showing what a
  // `paint(ctx, w, h)` drew on a 2D scratch canvas -- a 2D canvas is a scratch
  // surface here, and only GL reaches the screen. The error screen, the dev menu,
  // the logs and the performance readout are each one.
  function createPanel(x, y, w, h) {
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.style.position = 'fixed';
    canvas.style.left = x + 'px';
    canvas.style.top = y + 'px';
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
    text.width = w;
    text.height = h;
    var removed = false;
    return {
      draw: function (paint) {
        if (removed) return;
        paint(text.getContext('2d'), w, h);
        requestAnimationFrame(function () {
          if (removed) return;
          gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
          gl.useProgram(program);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, text);
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          var at = gl.getAttribLocation(program, 'p');
          gl.enableVertexAttribArray(at);
          gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        });
      },
      remove: function () {
        removed = true;
        if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      }
    };
  }

  function screenSize() {
    return { w: window.innerWidth || 1280, h: window.innerHeight || 720 };
  }

  function showOverlay(title, detail, footer) {
    try {
      var size = screenSize();
      if (!overlay) overlay = createPanel(0, 0, size.w, size.h);
      overlay.draw(function (ctx, w, h) {
        paintReport(ctx, w, h, title, detail, footer || 'Save a fix to reload.  Cmd+R reloads now.');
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

  // ---- device logs ---------------------------------------------------------
  //
  // Every console line is kept (the dev menu's Logs) and, on ScreenKit Go -- a
  // TV, whose own console nobody is watching -- sent to the dev server, which
  // prints it in the `screenkit dev` terminal. A window `screenkit dev` opened
  // itself already writes to that terminal, so it does not send.

  var LOG_LIMIT = 200;
  var logs = [];
  var outbox = [];
  var forwarding = !!dev.hasLauncher;

  function stringify(value) {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return value.stack || String(value);
    try {
      var json = JSON.stringify(value);
      return json === undefined ? String(value) : json;
    } catch (e) {
      return String(value);
    }
  }

  function captureConsole() {
    ['log', 'info', 'warn', 'error', 'debug'].forEach(function (level) {
      var original = console[level];
      if (typeof original !== 'function') return;
      console[level] = function () {
        var parts = [];
        for (var i = 0; i < arguments.length; i++) parts.push(stringify(arguments[i]));
        var line = { level: level, text: parts.join(' ') };
        logs.push(line);
        if (logs.length > LOG_LIMIT) logs.shift();
        if (forwarding) outbox.push(line);
        return original.apply(console, arguments);
      };
    });
    if (!forwarding) return;
    setInterval(function () {
      if (!outbox.length) return;
      var lines = outbox.splice(0, outbox.length);
      postJson('/@screenkit/send', {
        type: 'custom', event: 'screenkit:log',
        data: { device: (dev.device && dev.device.name) || 'device', lines: lines }
      }).then(null, function () {});
    }, 300);
  }

  // ---- the dev menu --------------------------------------------------------
  //
  // Menu on a remote (ContextMenu), or Cmd/Ctrl+D on a keyboard. While it is open
  // it takes every key, in the capture phase at window, before the app's own
  // listeners -- the app never sees a key meant for the menu.

  var menu = null;      // { panel, items, index, view: 'menu' | 'logs' }
  var perf = null;      // { panel, frames, since }

  function menuItems() {
    var items = [{ label: 'Reload', run: function () { dev.restart(); } }];
    if (dev.hasLauncher) items.push({ label: 'Back to ScreenKit Go', run: function () { dev.home(); } });
    items.push({ label: perf ? 'Hide performance' : 'Show performance', run: togglePerf });
    items.push({ label: 'Logs (' + logs.length + ')', run: function () { menu.view = 'logs'; drawMenu(); } });
    items.push({ label: 'Close', run: closeMenu });
    return items;
  }

  function drawMenu() {
    if (!menu) return;
    menu.panel.draw(function (ctx, w, h) {
      var size = Math.max(16, Math.round(h / 30));
      ctx.fillStyle = '#0d1117';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f0f6fc';
      ctx.font = 'bold ' + Math.round(size * 1.3) + 'px sans-serif';
      ctx.fillText(menu.view === 'logs' ? 'Logs' : 'ScreenKit dev menu', size * 2, size * 2.5);
      ctx.font = size + 'px sans-serif';
      ctx.fillStyle = '#8b949e';
      ctx.fillText(SERVER, size * 2, size * 4);
      if (menu.view === 'logs') {
        ctx.font = Math.round(size * 0.8) + 'px monospace';
        var rows = Math.floor((h - size * 8) / (size * 1.1));
        var shown = logs.slice(-rows);
        for (var i = 0; i < shown.length; i++) {
          ctx.fillStyle = shown[i].level === 'error' ? '#ff7b72' : shown[i].level === 'warn' ? '#e3b341' : '#c9d1d9';
          ctx.fillText(shown[i].text.split('\n')[0].slice(0, 160), size * 2, size * 6 + i * size * 1.1);
        }
        ctx.fillStyle = '#6e7681';
        ctx.font = size + 'px sans-serif';
        ctx.fillText('Back returns to the menu', size * 2, h - size * 1.5);
        return;
      }
      for (var j = 0; j < menu.items.length; j++) {
        var y = size * 6 + j * size * 2.4;
        if (j === menu.index) {
          ctx.fillStyle = '#1f6feb';
          ctx.fillRect(size * 1.5, y - size * 1.5, w - size * 3, size * 2.1);
        }
        ctx.fillStyle = '#f0f6fc';
        ctx.font = Math.round(size * 1.1) + 'px sans-serif';
        ctx.fillText(menu.items[j].label, size * 2.5, y);
      }
      ctx.fillStyle = '#6e7681';
      ctx.font = size + 'px sans-serif';
      ctx.fillText('Up/Down choose  |  OK selects  |  Back closes', size * 2, h - size * 1.5);
    });
  }

  function openMenu() {
    if (menu) return;
    var size = screenSize();
    menu = { panel: createPanel(0, 0, size.w, size.h), items: menuItems(), index: 0, view: 'menu' };
    drawMenu();
  }

  function closeMenu() {
    if (!menu) return;
    menu.panel.remove();
    menu = null;
  }

  function togglePerf() {
    closeMenu();
    if (perf) {
      perf.panel.remove();
      perf = null;
      return;
    }
    perf = { panel: createPanel(16, 16, 300, 60), frames: 0, since: Date.now(), worst: 0, last: 0 };
    var tick = function (now) {
      if (!perf) return;
      perf.frames++;
      if (perf.last) perf.worst = Math.max(perf.worst, now - perf.last);
      perf.last = now;
      var elapsed = Date.now() - perf.since;
      if (elapsed >= 500) {
        var fps = Math.round(perf.frames * 1000 / elapsed);
        var worst = perf.worst.toFixed(1);
        perf.panel.draw(function (ctx, w, h) {
          ctx.fillStyle = 'rgba(13,17,23,1)';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = fps >= 55 ? '#3fb950' : fps >= 30 ? '#e3b341' : '#ff7b72';
          ctx.font = 'bold 26px monospace';
          ctx.fillText(fps + ' fps', 14, 38);
          ctx.fillStyle = '#8b949e';
          ctx.font = '18px monospace';
          ctx.fillText('worst ' + worst + ' ms', 150, 36);
        });
        perf.frames = 0;
        perf.worst = 0;
        perf.since = Date.now();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function onKey(event) {
    var key = event.key;
    var opens = key === 'ContextMenu' || ((event.metaKey || event.ctrlKey) && (key === 'd' || key === 'D'));
    if (!menu && !opens) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    if (!menu) return openMenu();
    if (opens) return closeMenu();
    if (menu.view === 'logs') {
      if (key === 'Escape' || key === 'Backspace' || key === 'GoBack' || key === 'BrowserBack') {
        menu.view = 'menu';
        drawMenu();
      }
      return;
    }
    if (key === 'ArrowUp') menu.index = (menu.index + menu.items.length - 1) % menu.items.length;
    else if (key === 'ArrowDown') menu.index = (menu.index + 1) % menu.items.length;
    else if (key === 'Enter' || key === ' ') return menu.items[menu.index].run();
    else if (key === 'Escape' || key === 'Backspace' || key === 'GoBack' || key === 'BrowserBack') return closeMenu();
    else return;
    drawMenu();
  }

  function installDevTools() {
    captureConsole();
    window.addEventListener('keydown', onKey, true);
    // The app sees neither half of a key the menu took.
    window.addEventListener('keyup', function (event) {
      if (menu || event.key === 'ContextMenu') event.stopImmediatePropagation();
    }, true);
  }

  installDevTools();
  console.log(TAG + ' ' + SERVER);
  start(0);
})();
