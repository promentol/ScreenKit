// `node --test packages/@screenkit/cli/test` hands the runner a directory, which
// node loads as a module -- so this index is what it runs.
import './bundle.test.js'
import './polyfills.test.js'
import './commands.test.js'
import './doctor.test.js'
import './devices.test.js'
import './app-id.test.js'
import './android.test.js'
import './assets.test.js'
import './config.test.js'
import './platforms.test.js'
