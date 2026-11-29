// Decision cards carry the price of being wrong, the strongest counterargument, the options that
// were ruled out, and the condition that would change the answer. Radical mode makes these fields
// mandatory: a recommendation without a counterargument is not a decision, it is a hope.
export const REVERSIBILITY = ['reversible', 'partial', 'irreversible'];

export function validateDecision(decision) {
  const problems = [];
  if (!decision || typeof decision !== 'object') return ['decision object required'];
  const text = (value, name) => { if (typeof value !== 'string' || !value.trim()) problems.push(name + ' required'); };

  text(decision.recommendation, 'decision.recommendation');
  text(decision.counterargument, 'decision.counterargument');
  text(decision.cost_of_wrong, 'decision.cost_of_wrong');
  text(decision.what_would_change, 'decision.what_would_change');
  if (typeof decision.confidence !== 'number' || decision.confidence < 0 || decision.confidence > 1) {
    problems.push('decision.confidence must be 0..1');
  }
  if (!REVERSIBILITY.includes(decision.reversibility)) problems.push('decision.reversibility must be reversible|partial|irreversible');
  if (typeof decision.irreversible !== 'boolean') problems.push('decision.irreversible must be boolean');
  if (!Array.isArray(decision.ruled_out) || decision.ruled_out.length < 2) {
    problems.push('decision.ruled_out requires at least two options');
  } else {
    for (const entry of decision.ruled_out) {
      if (!entry || typeof entry.option !== 'string' || !entry.option.trim()) problems.push('ruled_out option required');
      if (!entry || typeof entry.reason !== 'string' || !entry.reason.trim()) problems.push('ruled_out reason required');
    }
  }
  return problems;
}
