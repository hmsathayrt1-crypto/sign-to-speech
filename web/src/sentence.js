// Builds one Arabic sentence from a sequence of recognized signs, by rule,
// in the browser. Sign language has no prepositions or verb inflection, so
// each sign's category (lexicon.json) decides which clause it joins:
//
//   مريض، صداع، حمى، صيدلية  →  أنا مريض، عندي صداع وحمى، أريد الذهاب إلى الصيدلية
//
// Returns the text and its spoken units; each unit has a pre-generated
// voice clip (training/make_voice.py), so the sentence can be spoken with
// no server and no device voice.
import lexicon from './lexicon.json' with { type: 'json' };

const T = lexicon.templates;

/** Joins forms Arabic-style: "صداع وحمى وإسهال". */
function joinAnd(forms) {
  const text = forms.map((f, i) => (i === 0 ? f : T.and + f)).join(' ');
  const units = forms.flatMap((f, i) => (i === 0 ? [f] : [T.and, f]));
  return { text, units };
}

function clause(lead, list) {
  const j = joinAnd(list);
  return { text: `${lead} ${j.text}`, units: [lead, ...j.units] };
}

/** @param {number[]} ids KArSL sign ids in the order they were signed. */
export function buildSentence(ids) {
  const by = { body: [], symptom: [], need: [], place: [], state: [], verb: [], topic: [] };
  for (const id of ids) {
    const entry = lexicon.signs[id];
    if (entry && !by[entry.cat].some((e) => e.form === entry.form)) by[entry.cat].push(entry);
  }
  const forms = (cat) => by[cat].map((e) => e.form);
  const clauses = [];

  if (by.state.length) clauses.push(clause(T.i, forms('state')));
  if (by.verb.length) clauses.push(clause(T.i, forms('verb')));

  // A body part attaches to the first symptom that can be located
  // ("ألم في القلب"); otherwise it becomes "مشكلة في ...".
  const symptoms = forms('symptom');
  if (by.body.length) {
    const body = joinAnd(forms('body'));
    const at = by.symptom.findIndex((e) => e.local);
    const what = at >= 0 ? [symptoms[at]] : [T.problem];
    clauses.push({
      text: `${T.have} ${what[0]} ${T.in} ${body.text}`,
      units: [T.have, ...what, T.in, ...body.units],
    });
    const rest = symptoms.filter((_, i) => i !== at);
    if (rest.length) {
      // "…، وعندي حمى" keeps the other symptoms out of the located phrase.
      const c = clause(T.have, rest);
      clauses.push({ text: T.and + c.text, units: [T.and, ...c.units] });
    }
  } else if (symptoms.length) {
    clauses.push(clause(T.have, symptoms));
  }

  if (by.need.length) clauses.push(clause(T.need, forms('need')));
  if (by.place.length) clauses.push(clause(T.go, forms('place')));
  if (by.topic.length) clauses.push(clause(T.ask, forms('topic')));

  return {
    text: clauses.map((c) => c.text).join('، ') + (clauses.length ? '.' : ''),
    units: clauses.flatMap((c) => c.units),
  };
}
