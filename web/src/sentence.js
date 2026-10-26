// Builds one Arabic sentence from recognized signs, by rule, in the browser.
// Sign language has no prepositions or verb inflection, so each sign's
// category (lexicon.json) decides how it joins the sentence, in the order
// it was signed:
//
//   شكراً، متعب                 →  شكراً، أنا متعب.
//   يحب، أم                      →  أنا أحب أمي.
//   مريض، صداع، حمى، صيدلية     →  أنا مريض، عندي صداع وحمى، أريد الذهاب إلى الصيدلية.
//   م، ح، م، د                   →  محمد.
//   ✋ (مرحبا)، 🤟 (أحبك)          →  مرحبا، أحبك.
//
// Returns the text and its spoken units; each unit has a pre-generated
// voice clip (training/make_voice.py), except spelled names, whose units
// fall back to their letters.
import lexicon from './lexicon.json' with { type: 'json' };

const T = lexicon.templates;

/** Joins forms Arabic-style: "صداع وحمى وإسهال". */
function joinAnd(forms) {
  return {
    text: forms.map((f, i) => (i === 0 ? f : T.and + f)).join(' '),
    units: forms.flatMap((f, i) => (i === 0 ? [f] : [T.and, f])),
  };
}

/** Letters signed in a row become one word; "ال" and "لا" are pieces too. */
function spell(letters) {
  return letters.map((l) => l.form).join('');
}

/**
 * Turns the signs into tokens, merging runs of letters into names. An item
 * is a lexicon id, or a ready token such as an easy-gesture phrase
 * ({ cat: 'phrase', form }).
 * @param {(number | string | {cat: string, form: string})[]} ids
 */
function tokens(ids) {
  const out = [];
  let letters = [];
  const flush = () => {
    if (letters.length) out.push({ cat: 'name', form: spell(letters), units: letters.map((l) => l.form) });
    letters = [];
  };
  for (const id of ids) {
    const e = typeof id === 'object' ? id : lexicon.signs[id];
    if (!e) continue;
    if (e.cat === 'letter') {
      letters.push(e);
      continue;
    }
    flush();
    out.push({ ...e, units: [e.form] });
  }
  flush();
  return out;
}

// Clause kinds and the word that opens each.
const LEAD = { feel: T.i, verb: T.i, want: T.want, have: T.have, need: T.need, go: T.go, ask: T.ask };

/** @param {Parameters<typeof tokens>[0]} ids signs in the order they were signed. */
export function buildSentence(ids) {
  const clauses = [];
  let open = null; // the clause new signs can still join

  const start = (kind, extra = {}) => {
    open = { kind, items: [], objects: [], tail: [], ...extra };
    clauses.push(open);
    return open;
  };
  const addUnique = (list, tok) => {
    if (!list.some((t) => t.form === tok.form)) list.push(tok);
  };

  for (const tok of tokens(ids)) {
    switch (tok.cat) {
      case 'greet':
      case 'phrase':
        clauses.push({ kind: 'fixed', items: [tok] });
        open = null;
        break;
      case 'feel':
        addUnique(open?.kind === 'feel' ? open.items : start('feel').items, tok);
        break;
      case 'verb':
        // "أنا آكل وأشرب" until an object arrives; then a new clause.
        if (open?.kind === 'verb' && open.objects.length === 0) addUnique(open.items, tok);
        else start('verb').items.push(tok);
        break;
      case 'number':
        clauses.push({ kind: 'fixed', items: [tok] });
        open = null;
        break;
      case 'people':
      case 'thing':
        if (open?.kind === 'verb' || open?.kind === 'want') addUnique(open.kind === 'verb' ? open.objects : open.items, tok);
        else start('want').items.push(tok);
        break;
      case 'name':
        if (open?.kind === 'verb') open.objects.push(tok);
        else {
          clauses.push({ kind: 'fixed', items: [tok] });
          open = null;
        }
        break;
      case 'place':
        addUnique(open?.kind === 'go' ? open.items : start('go').items, tok);
        break;
      case 'direction':
        // "أريد المفتاح هناك": a direction finishes the clause before it.
        if (open) open.tail.push(tok);
        else clauses.push({ kind: 'fixed', items: [tok] });
        break;
      case 'symptom':
        addUnique(open?.kind === 'have' ? open.items : start('have').items, tok);
        break;
      case 'body': {
        // A body part locates the latest symptom that can be located
        // ("ألم في القلب"); otherwise it becomes "مشكلة في ...".
        const have = open?.kind === 'have' ? open : start('have');
        const target = [...have.items].reverse().find((t) => t.local) ??
          have.items.find((t) => t.problem) ??
          (() => {
            const p = { form: T.problem, units: [T.problem], problem: true, at: [] };
            have.items.push(p);
            return p;
          })();
        target.at ??= [];
        addUnique(target.at, tok);
        break;
      }
      case 'need':
        addUnique(open?.kind === 'need' ? open.items : start('need').items, tok);
        break;
      case 'topic':
        addUnique(open?.kind === 'ask' ? open.items : start('ask').items, tok);
        break;
    }
  }

  const rendered = clauses.map((c) => {
    const parts = [];
    const units = [];
    const push = (text, u) => {
      parts.push(text);
      units.push(...u);
    };
    if (LEAD[c.kind]) push(LEAD[c.kind], [LEAD[c.kind]]);
    // Each item with its location ("ألم في القلب والكبد"), joined with و.
    c.items.forEach((t, i) => {
      const at = t.at?.length ? joinAnd(t.at.map((a) => a.form)) : null;
      const text = (i ? T.and : '') + t.form + (at ? ` ${T.in} ${at.text}` : '');
      push(text, [...(i ? [T.and] : []), ...t.units, ...(at ? [T.in, ...at.units] : [])]);
    });
    if (c.objects?.length) {
      c.objects.forEach((t, i) => push((i ? T.and : '') + t.form, [...(i ? [T.and] : []), ...t.units]));
    }
    for (const t of c.tail ?? []) push(t.form, t.units);
    return { text: parts.join(' '), units };
  });

  return {
    text: rendered.map((r) => r.text).join('، ') + (rendered.length ? '.' : ''),
    units: rendered.flatMap((r) => r.units),
  };
}
