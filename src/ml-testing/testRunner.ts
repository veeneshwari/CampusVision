import { trainAllModels } from '../ml-training/trainer.ts';
import { runModelEvaluationSuite } from './evaluator.ts';

trainAllModels([], [], []);
const report = runModelEvaluationSuite();

console.log('=== Visioncampus ML Testing & Evaluation Report ===');
for (const s of report.summaries) {
  console.log(`- ${s.model_name}: ${s.accuracy_or_r2}% (${s.metric_label}, n=${s.dataset_size})`);
}
for (const tc of report.testCases) {
  console.log(`[${tc.passed ? 'PASS' : 'FAIL'}] ${tc.name}: ${tc.details}`);
}

if (!report.passedAll) {
  process.exit(1);
}
