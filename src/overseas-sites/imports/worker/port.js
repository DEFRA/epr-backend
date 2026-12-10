/**
 * @import { OrsImportFile } from '../repository/port.js'
 * @import { SystemLogHumanActor } from '#system-logs/index.js'
 *
 * @typedef {Object} OrsImportsCommandExecutor
 * @property {(importId: string, files: OrsImportFile[], user?: SystemLogHumanActor) => Promise<void>} importOverseasSites
 *   - imports the files an upload added. The command carries them because a
 *   read of the import, from a secondary, can miss them.
 */

export {} // NOSONAR: javascript:S7787 - Required to make this file a module for JSDoc @import
