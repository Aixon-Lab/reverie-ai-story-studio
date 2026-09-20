/** Explicit synthetic evaluation. Never reads app settings, runtime files or keys. */
import { createJevClient, JEV_MODEL } from '../server/providers/jev';
import { evaluateJev, JEV_EVALUATION_CASES } from '../server/jev/evaluation';
import { evaluateJevWorkflows, JEV_WORKFLOW_CASES } from '../server/jev/workflowEvaluation';
import { compareJevTurnDirector } from '../server/jev/comparison';
import { evaluateJevRealism, JEV_REALISM_CASES } from '../server/jev/realismEvaluation';

const args = process.argv.slice(2);
if (args.some(arg => !['--live', '--workflows', '--compare', '--realism'].includes(arg)) || new Set(args).size !== args.length
  || ['--workflows', '--compare', '--realism'].filter(arg => args.includes(arg)).length > 1) {
  console.error('Usage: npm run eval:jev [-- --live] [--workflows | --compare | --realism]');
  process.exitCode = 2;
} else if (!args.includes('--live')) {
  const fixtures = args.includes('--realism') ? JEV_REALISM_CASES : args.includes('--workflows') ? JEV_WORKFLOW_CASES : JEV_EVALUATION_CASES;
  console.log(JSON.stringify({ mode: 'dry-run', model: JEV_MODEL, cases: args.includes('--compare') ? ['address', 'mention', 'human'] : fixtures.map(c => c.id),
    maxInferenceRequests: args.includes('--compare') ? 6 : fixtures.length,
    networkRequests: 0, instructions: 'For live synthetic inference, supply JEV_EVAL_API_KEY in the environment and pass --live. No application runtime files are accessed.' }, null, 2));
} else {
  const key = process.env.JEV_EVAL_API_KEY;
  if (!key?.trim()) {
    console.error('Live evaluation requires JEV_EVAL_API_KEY. No application credentials were read and no inference was attempted.');
    process.exitCode = 2;
  } else if (args.includes('--compare')) {
    const report = await compareJevTurnDirector(key);
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), ...report }, null, 2));
    if (!report.allCorrect) process.exitCode = 1;
  } else {
    const client = createJevClient(async () => key);
    const report = args.includes('--realism') ? await evaluateJevRealism(client.decide) : args.includes('--workflows') ? await evaluateJevWorkflows(client.decide)
      : await evaluateJev(request => client.decide({ jevEnabled: true }, request));
    console.log(JSON.stringify({ mode: 'live-synthetic', timestamp: new Date().toISOString(), ...report,
      usage: client.getStatus(), scope: 'Synthetic decision smoke test only; not overall roleplay quality or comparative savings.' }, null, 2));
    if (!report.allPassed) process.exitCode = 1;
  }
}
