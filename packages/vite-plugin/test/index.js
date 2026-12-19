// `node --test packages/vite-plugin/test` hands the runner a
// directory, which node loads as a module -- so this index is what it runs.
import './plugin.test.js'
import './config.test.js'
import './dev.test.js'
import './discovery.test.js'
