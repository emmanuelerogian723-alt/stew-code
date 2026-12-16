/**
 * Model router.
 * Cheap models explore; strong models implement, debug and review.
 * A task is never routed to a model that cannot call tools.
 */

const STRONG_HINTS = /\b(architect|architecture|refactor|redesign|migrate|migration|security|auth|database|schema|concurren|race|deadlock|optimi[sz]e|performance|debug|root cause|entire|whole repo|all files|end to end|design)\b/i;
const CHEAP_HINTS = /\b(search|list|find|where|which file|summari[sz]e|explain|describe|read|show|look up|count|grep)\b/i;

export function classifyTask(task) {
  const text = String(task || '');
  const strong = (text.match(new RegExp(STRONG_HINTS, 'gi')) || []).length;
  const cheap = (text.match(new RegExp(CHEAP_HINTS, 'gi')) || []).length;
  const lengthScore = text.length > 600 ? 2 : text.length > 200 ? 1 : 0;
  const score = strong * 2 + lengthScore - cheap;
  const complexity = score >= 3 ? 'high' : score >= 1 ? 'medium' : 'low';
  return {
    complexity,
    score,
    reasons: [
      strong ? strong + ' strong hint(s)' : null,
      cheap ? cheap + ' exploration hint(s)' : null,
      lengthScore ? 'long instruction' : null,
    ].filter(Boolean),
  };
}

export function modelsFor(config) {
  const cheap = config.smallModel || 'stew-fast';
  const strong = config.strongModel || (config.model && config.model !== 'auto' ? config.model : 'stew-smart');
  return { cheap, strong };
}

/** Pick a model for this phase of the work. */
export function chooseModel({ config, task = '', phase = 'implement' }) {
  if (config.model && config.model !== 'auto') {
    return { model: config.model, reason: 'manual model selection' };
  }
  const { cheap, strong } = modelsFor(config);
  const { complexity, reasons } = classifyTask(task);

  if (phase === 'plan' || phase === 'explore' || phase === 'summarize') {
    return { model: complexity === 'high' && phase === 'plan' ? strong : cheap, reason: phase + ' phase, ' + complexity + ' complexity' };
  }
  if (phase === 'review') return { model: strong, reason: 'review needs the strongest model' };
  if (complexity === 'low') return { model: cheap, reason: 'low complexity' + (reasons.length ? ' (' + reasons.join(', ') + ')' : '') };
  return { model: strong, reason: complexity + ' complexity' + (reasons.length ? ' (' + reasons.join(', ') + ')' : '') };
}
