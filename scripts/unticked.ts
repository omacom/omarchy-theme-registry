/**
 * Print the boxes the submission form requires that an issue leaves unticked, one per line.
 * GitHub requires them in the form itself, but not of an issue opened from the command line.
 *
 *   node scripts/unticked.ts body.md
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { uncheckedBoxes } from '@omarchy-themes/validator';
import { ROOT } from './lib.ts';

const [bodyFile] = process.argv.slice(2);
if (!bodyFile) throw new Error('usage: unticked.ts <issue-body-file>');
const form = join(ROOT, '.github/ISSUE_TEMPLATE/submit-theme.yml');
for (const box of uncheckedBoxes(await readFile(bodyFile, 'utf8'), await readFile(form, 'utf8')))
	console.log(box);
