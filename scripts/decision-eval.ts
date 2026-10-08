/** Explicit synthetic evaluation. Never reads app settings, runtime files or keys. */
import { createDecisionClient, DECISION_MODEL } from '../server/providers/decisions';
import { evaluateDecisions, DECISION_EVALUATION_CASES } from '../server/decisions/evaluation';
import { evaluateDecisionWorkflows, DECISION_WORKFLOW_CASES } from '../server/decisions/workflowEvaluation';
import { compareDecisionTurnDirector } from '../server/decisions/comparison';
import { evaluateDecisionRealism, DECISION_REALISM_CASES } from '../server/decisions/realismEvaluation';

const args = process.argv.slice(2);
if (args.some(arg => !['--live', '--workflows', '--compare', '--realism'].includes(arg)) || new Set(args).size !== args.length
  || ['--workflows', '--compare', '--realism'].filter(arg => args.includes(arg)).length > 1) {
  console.error('Usage: npm run eval:decisions [-- --live] [--workflows | --compare | --realism]');
  process.exitCode = 2;
} else if (!args.includes('--live')) {
  const fixtures = args.includes('--realism') ? DECISION_REALISM_CASES : args.includes('--workflows') ? DECISION_WORKFLOW_CASES : DECISION_EVALUATION_CASES;
  console.log(JSON.stringify({ mode: 'dry-run', model: DECISION_MODEL, cases: args.includes('--compare') ? ['address', 'mention', 'human'] : fixtures.map(c => c.id),
    maxInferenceRequests: args.includes('--compare') ? 6 : fixtures.length,
    networkRequests: 0, instructions: 'For live synthetic inference, supply DECISION_EVAL_API_KEY in the environment and pass --live. No application runtime files are accessed.' }, null, 2));
} else {
  const key = process.env.DECISION_EVAL_API_KEY;
  if (!key?.trim()) {
    console.error('Live evaluation requires DECISION_EVAL_API_KEY. No application credentials were read and no inference was attempted.');
    process.exitCode = 2;
  } else if (args.includes('--compare')) {
    const report = await compareDecisionTurnDirector(key);
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), ...report }, null, 2));
    if (!report.allCorrect) process.exitCode = 1;
  } else {
    const client = createDecisionClient(async () => key);
    const report = args.includes('--realism') ? await evaluateDecisionRealism(client.decide) : args.includes('--workflows') ? await evaluateDecisionWorkflows(client.decide)
      : await evaluateDecisions(request => client.decide({ decisionsEnabled: true }, request));
    console.log(JSON.stringify({ mode: 'live-synthetic', timestamp: new Date().toISOString(), ...report,
      usage: client.getStatus(), scope: 'Synthetic decision smoke test only; not overall roleplay quality or comparative savings.' }, null, 2));
    if (!report.allPassed) process.exitCode = 1;
  }
}
