/**
 * Deterministic grid layout for sequence diagrams.
 *
 * Columns: participants left to right. A header is as wide as the widest word of its label
 * needs, and the gap between two neighbours grows so that every message label fits between
 * the lifelines it spans, and every note has room for the widest word of its text. Rows: every message, note, block header,
 * section separator and block end gets a row of its own, so frame labels never sit on top of
 * message labels, and a block that opens right after another has closed starts below a gap,
 * so each frame keeps its own border. Notes take the gap next to their lifeline instead of
 * overlapping the next one, and are as tall as their wrapped text needs, so the rows below a
 * long note move down. A final pass reports any text boxes that still overlap, so the agent
 * can tell the user.
 */

import { widestLine, roomFor } from './text-metrics.mjs';
import { wrapText, wrappedLines, widestWord, LABEL_PAD } from './layout-graph.mjs';

export const SEQUENCE_METRICS = {
  participantWidth: 120,
  minGap: 60,
  headerHeight: 40,
  topMargin: 100,
  leftMargin: 80,
  bottomMargin: 40,
  rowPitch: 40,
  blockOpenHeight: 34,
  sectionHeight: 30,
  blockCloseHeight: 16,
  // Frames that end below one message: the innermost closes this far below the room the
  // message keeps under its arrow, and each frame around it one `blockGap` further down.
  nestedCloseHeight: 4,
  blockGap: 12,
  noteHeight: 36,
  noteRowGap: 12,
  activationWidth: 10,
  frameInset: 16,
  labelHeight: 16,
};

/** The folded corner of a note: how far it cuts into the top and the right side of the box. */
export const NOTE_FOLD = 14;
/**
 * Clear space between a note's border and its text. On the left it is the padding every node
 * label keeps. On the right it is the fold plus 4 px, so a first line that fills the note
 * stops short of the folded corner. The height below counts it and the emitter draws it as
 * label spacing, so draw.io wraps the text at the width the height was measured for.
 */
export const NOTE_PAD = { left: LABEL_PAD, right: NOTE_FOLD + 4 };

/** Room for a label that does not wrap: its widest line and 6 px on each side. */
const textWidth = (text) => Math.ceil(widestLine(text)) + 12;
const lineCount = (text) => String(text).split(/\r\n?|\n/).length;

/**
 * The label of a block frame (in its tab) or of an `else`/`and` separator: 20 px for one line
 * and a label line more for each line the author broke it into. It never wraps, since the tab
 * and the patch under a separator label are as wide as its widest line.
 */
export const frameLabelHeight = (label, m = SEQUENCE_METRICS) => 20 + m.labelHeight * (lineCount(label) - 1);

/**
 * Width of a participant's header: `participantWidth`, or more when the label has a word
 * that needs it. The header wraps its label at spaces, but a word cannot break (a class or
 * method name is one word however long), so the box grows until that word fits with the
 * usual room on each side. Even, so the lifeline stands on a whole pixel.
 */
/**
 * The least width of a note: its text wraps at the words, but a word cannot break, so the
 * note holds the widest one, with the room a renderer may need, inside its padding.
 */
const noteNeed = (label) => roomFor(widestWord(label)) + NOTE_PAD.left + NOTE_PAD.right;

/** How far the loop of a self-message stands off its lifeline, and the clear space its label keeps to the activation bar. */
export const SELF_LOOP = { out: 50, clear: 6 };

/**
 * Where the label of a self-message stands. A short one is centred over the far side of the
 * loop, as draw.io places an edge label. One too wide for that would reach back over the
 * lifeline and be cut by the activation bar, so it starts right of the bar instead and runs
 * away from the lifeline. `left` and `right` are offsets from the lifeline's centre.
 */
export function selfLabelBox(label, m = SEQUENCE_METRICS) {
  const width = Math.ceil(widestLine(label));
  const start = m.activationWidth / 2 + SELF_LOOP.clear;
  if (SELF_LOOP.out - width / 2 >= start) return { aligned: false, left: SELF_LOOP.out - width / 2, right: SELF_LOOP.out + width / 2, width };
  return { aligned: true, left: start, right: start + width, width };
}

/**
 * The stereotype line a lifeline head shows above its label, by participant kind. Heads are
 * plain boxes, so the kind is told by this line (and by a figure above the head of an actor).
 */
export const LIFELINE_STEREOTYPE = { participant: null, actor: null, boundary: 'boundary', control: 'control', entity: 'entity', database: 'database' };

/** One line of a head's label in draw.io's 12 px font, and the room kept above and below the text. */
const HEADER_LINE = 15;
const HEADER_PAD = 5;

/**
 * Height of the lifeline heads: `headerHeight`, or more when a head holds more lines than that
 * fits. A head shows its stereotype on a line of its own and wraps its label at its width, so a
 * long label in a head of the least width takes three or four lines. Every head takes the
 * height of the tallest, so the heads stay level and the first message starts below them all.
 */
const headerHeightOf = (participants, widths, m) => participants.reduce((h, p, i) => {
  const lines = wrappedLines(p.label, widths[i]) + (LIFELINE_STEREOTYPE[p.kind ?? 'participant'] ? 1 : 0);
  return Math.max(h, 2 * HEADER_PAD + HEADER_LINE * lines);
}, m.headerHeight);

const headerWidth = (label, m) => Math.max(m.participantWidth, 2 * Math.ceil((widestWord(label) + 2 * LABEL_PAD) / 2));

/**
 * @param {object} ir validated sequence IR
 * @returns {{
 *   participants: Map<string,{x:number,y:number,width:number,height:number,centerX:number,index:number}>,
 *   headerHeight: number,
 *   rows: Array<{type:string,id?:string,block?:string,section?:number,y:number,height:number}>,
 *   messageY: (id: string) => number,
 *   activations: Array<{id:string,participant:string,startY:number,endY:number}>,
 *   frames: Array<{id:string,x:number,y:number,width:number,height:number,tabWidth:number,sections:Array<{label:string,y:number,width:number,height:number}>,depth:number}>,
 *   notes: Map<string,{x:number,y:number,width:number,height:number}>,
 *   totalHeight: number,
 *   warnings: Array<{path:string,message:string}>,
 *   metrics: object
 * }}
 */
export function layoutSequence(ir, m = SEQUENCE_METRICS) {
  const index = new Map(ir.participants.map((p, i) => [p.id, i]));
  const n = ir.participants.length;

  // Column gaps, from one lifeline to the next: at least minGap of clear space between the
  // two headers, widened until every label fits its span.
  const widths = ir.participants.map((p) => headerWidth(p.label, m));
  const headerHeight = headerHeightOf(ir.participants, widths, m);
  const gaps = Array.from({ length: Math.max(n - 1, 0) }, (_, i) => (widths[i] + widths[i + 1]) / 2 + m.minGap);
  // A note beside its lifeline stands in the gap to the next one, 12 px off each lifeline, and
  // a note over its lifeline takes half its width from the gap on each side. The gap grows
  // until the note is as wide as `noteNeed` says; a note at the edge of the diagram has no
  // neighbour to make room for. A note over two lifelines is 40 px wider than their distance.
  const widen = (k, least) => { if (k >= 0 && k < gaps.length) gaps[k] = Math.max(gaps[k], least); };
  const across = [];
  for (const note of ir.notes ?? []) {
    const need = noteNeed(note.label);
    const [i, j] = note.participants.map((id) => index.get(id));
    if (j !== undefined) { if (i !== j) across.push({ lo: Math.min(i, j), hi: Math.max(i, j), need: need - 40 }); }
    else if ((note.position ?? 'right') === 'left') widen(i - 1, need + 24);
    else if (note.position === 'over') { widen(i - 1, need / 2 + 12); widen(i, need / 2 + 12); }
    else widen(i, need + 24);
  }
  // The label of a self-message that starts beside the activation bar runs into the gap to the
  // next lifeline: the gap holds it, with room before that lifeline's own activation bar.
  for (const msg of ir.messages) {
    if (msg.from !== msg.to) continue;
    const box = selfLabelBox(msg.label, m);
    if (box.aligned) widen(index.get(msg.from), box.right + m.activationWidth / 2 + 12);
  }
  const spanning = ir.messages
    .filter((msg) => msg.from !== msg.to)
    .map((msg) => ({ lo: Math.min(index.get(msg.from), index.get(msg.to)), hi: Math.max(index.get(msg.from), index.get(msg.to)), need: textWidth(msg.label) + 24 }))
    .concat(across)
    .sort((a, b) => (a.hi - a.lo) - (b.hi - b.lo));
  for (const s of spanning) {
    const span = gaps.slice(s.lo, s.hi).reduce((sum, g) => sum + g, 0);
    if (span < s.need) {
      const extra = (s.need - span) / (s.hi - s.lo);
      for (let k = s.lo; k < s.hi; k++) gaps[k] += extra;
    }
  }
  const participants = new Map();
  let centerX = m.leftMargin + (widths[0] ?? 0) / 2;
  ir.participants.forEach((p, i) => {
    participants.set(p.id, { x: centerX - widths[i] / 2, y: m.topMargin, width: widths[i], height: 0, centerX, index: i });
    if (i < n - 1) centerX += gaps[i];
  });
  const gapRight = (i) => (i < n - 1 ? gaps[i] : m.participantWidth + 160);
  const gapLeft = (i) => (i > 0 ? gaps[i - 1] : m.participantWidth + 160);

  // Blocks: ranges over message indexes, outer blocks first.
  const order = new Map(ir.messages.map((msg, i) => [msg.id, i]));
  const blocks = (ir.blocks ?? []).map((b, i) => {
    const sections = [{ label: `${b.kind} ${b.label}`, ids: b.messages }, ...(b.branches ?? []).map((br) => ({ label: b.kind === 'alt' ? `else ${br.label}` : `and ${br.label}`, ids: br.messages }))]
      .map((s) => {
        const idx = s.ids.map((id) => order.get(id));
        return { label: s.label, start: Math.min(...idx), end: Math.max(...idx) };
      });
    return { id: b.id, index: i, sections, start: sections[0].start, end: sections[sections.length - 1].end, all: [...b.messages, ...(b.branches ?? []).flatMap((br) => br.messages)] };
  });
  const span = (b) => b.end - b.start;
  const outerFirst = (a, b) => span(b) - span(a) || a.index - b.index;
  const innerFirst = (a, b) => outerFirst(b, a);
  for (const b of blocks) b.depth = blocks.filter((o) => o !== b && o.start <= b.start && b.end <= o.end).length;
  const maxDepth = blocks.reduce((d, b) => Math.max(d, b.depth), 0);

  // Notes sit in the gap beside their lifeline; a two-participant note spans both. A note is
  // `noteHeight` tall for one line and grows by a line height for every line its text wraps
  // to at the padded width, so the text stays inside the top and bottom borders. It is never
  // narrower than its widest word needs (the gaps above were widened for that). Its y
  // follows from its row.
  const notes = ir.notes ?? [];
  const noteBoxes = new Map();
  for (const note of notes) {
    const first = participants.get(note.participants[0]);
    const need = noteNeed(note.label);
    let left;
    let width;
    if (note.participants.length === 2) {
      const second = participants.get(note.participants[1]);
      left = Math.min(first.centerX, second.centerX) - 20;
      width = Math.max(Math.abs(second.centerX - first.centerX) + 40, need);
    } else if ((note.position ?? 'right') === 'left') {
      width = Math.max(Math.min(gapLeft(first.index) - 24, 220), need);
      left = first.centerX - 12 - width;
    } else if (note.position === 'over') {
      width = Math.max(Math.min(gapRight(first.index) - 24, 220), need);
      left = first.centerX - width / 2;
    } else {
      width = Math.max(Math.min(gapRight(first.index) - 24, 220), need);
      left = first.centerX + 12;
    }
    const lines = wrapText(note.label, width - NOTE_PAD.left - NOTE_PAD.right).lines;
    noteBoxes.set(note.id, { x: left, y: 0, width, height: m.noteHeight + m.labelHeight * (lines - 1) });
  }
  const noteRow = (note) => ({ type: 'note', id: note.id, height: noteBoxes.get(note.id).height + m.noteRowGap });

  // Rows.
  const rows = [];
  for (const note of notes) if (note.after === undefined) rows.push(noteRow(note));
  ir.messages.forEach((msg, i) => {
    for (const b of [...blocks].sort(outerFirst)) {
      const k = b.sections.findIndex((s, si) => si > 0 && s.start === i);
      // A separator label of several lines stands centred on its line, so the row grows by them.
      if (k > 0) rows.push({ type: 'section', block: b.id, section: k, height: m.sectionHeight + frameLabelHeight(b.sections[k].label, m) - 20 });
    }
    // A block that opens right where another has closed would draw its top edge on that
    // block's bottom edge, and the two frames would read as one; a gap row keeps both lines.
    const opening = blocks.filter((b) => b.start === i).sort(outerFirst);
    if (opening.length > 0 && rows.at(-1)?.type === 'block-close') rows.push({ type: 'gap', height: m.blockGap });
    // A tab of several lines is taller, and the first row of the block moves down below it.
    for (const b of opening) rows.push({ type: 'block-open', block: b.id, height: m.blockOpenHeight + frameLabelHeight(b.sections[0].label, m) - 20 });
    // A label of several lines (a `ref` adds one) stands above its arrow, so its row grows.
    rows.push({ type: 'message', id: msg.id, height: m.rowPitch + m.labelHeight * (lineCount(msg.label) - 1) });
    for (const note of notes) if (note.after === msg.id) rows.push(noteRow(note));
    // Frames nested in each other that end at this message would each add a full close row,
    // and the innermost would stand over a band of empty frame that grows with the depth. They
    // close in short steps instead; a frame that ends alone keeps its row.
    const closing = blocks.filter((b) => b.end === i).sort(innerFirst);
    for (const [k, b] of closing.entries()) {
      rows.push({ type: 'block-close', block: b.id, height: closing.length === 1 ? m.blockCloseHeight : k === 0 ? m.nestedCloseHeight : m.blockGap, ...(closing.length > 1 ? { nested: true } : {}) });
      // A note that follows the block stands below its frame (and inside the frames around it).
      for (const note of notes) if (note.after === b.id) rows.push(noteRow(note));
    }
  });
  let y = m.topMargin + headerHeight + m.rowPitch / 2;
  for (const row of rows) {
    // The arrow of a message keeps half a row pitch below it; extra label lines go above.
    row.y = row.type === 'message' ? y + row.height - m.rowPitch / 2 : y + row.height / 2;
    y += row.height;
  }
  const totalHeight = y + m.bottomMargin;
  for (const p of participants.values()) p.height = totalHeight - m.topMargin;
  const rowOf = (type, key) => rows.find((r) => r.type === type && (type === 'message' || type === 'note' ? r.id === key : r.block === key));
  const messageY = (id) => rowOf('message', id).y;
  for (const [id, box] of noteBoxes) box.y = rowOf('note', id).y - box.height / 2;

  // Activations: a sync call activates the target until a return from it to the caller. A
  // return inside one branch of an alt or par does not end the call for the other branches:
  // the activation runs on to the last message the participant sends or receives in that
  // block, so a reply in an else branch still leaves an active lifeline.
  //
  // A return in a block, or in a branch of one, that the call itself is not in is taken on
  // one path only: an early exit in an opt, a reply in one branch of an alt. On the other
  // path the call is still running, so that return leaves the activation open. It then runs
  // on over the participant's own work, that is the messages it sends and the returns it
  // gets, to its next return to the caller. It ends at the conditional return after all when
  // the participant is called again before it has done anything, since that call starts a
  // new activation; at the participant's last message when no further return follows; and
  // never later than the end of a block the call is in.
  //
  // A call that gets no reply shows a bar one row long. It stops short of what the next rows
  // draw on its lifeline: the label of a later message whose arrow passes this lifeline (the
  // label stands above the arrow, where the end of the bar would lie under its first letters),
  // and the bottom of nested frames that close in short steps right below the call.
  const labelBoxOf = (msg) => {
    const w = Math.ceil(widestLine(msg.label));
    const h = m.labelHeight * lineCount(msg.label);
    const mid = (participants.get(msg.from).centerX + participants.get(msg.to).centerX) / 2;
    return { left: mid - w / 2, right: mid + w / 2, top: messageY(msg.id) - h - 2, bottom: messageY(msg.id) - 2 };
  };
  const unansweredEnd = (a) => {
    let end = a.startY + m.rowPitch;
    const x = participants.get(a.participant).centerX;
    const half = m.activationWidth / 2 + 2;
    for (const msg of ir.messages.slice(a.call + 1)) {
      if (msg.from === msg.to) continue;
      const box = labelBoxOf(msg);
      if (box.top >= end) break;
      if (box.left < x + half && x - half < box.right) end = Math.min(end, box.top - 2);
    }
    const next = rows[rows.findIndex((r) => r.type === 'message' && r.id === ir.messages[a.call].id) + 1];
    if (next?.type === 'block-close' && next.nested) end = Math.min(end, next.y - next.height / 2);
    return Math.max(end, a.startY + m.rowPitch / 4);
  };
  const sectionsAt = (i) => blocks.flatMap((b) => b.sections.map((s, k) => (s.start <= i && i <= s.end ? `${b.index}/${k}` : null)).filter(Boolean));
  const closed = [];
  const open = [];
  const close = (a, end) => {
    open.splice(open.indexOf(a), 1);
    closed.push({ ...a, endY: messageY(ir.messages[end].id) });
  };
  ir.messages.forEach((msg, i) => {
    const kind = msg.kind ?? 'sync';
    for (const a of open.filter((o) => o.last !== undefined && i > o.limit)) close(a, a.last);
    let returning;
    if (kind === 'return') {
      returning = open.findLast((a) => a.participant === msg.from && a.caller === msg.to);
      if (returning) {
        let end = i;
        for (const b of blocks) {
          const section = b.sections.findIndex((s) => s.start <= i && i <= s.end);
          if (section < 0 || section === b.sections.length - 1) continue;
          for (let j = i + 1; j <= b.end; j++) {
            const later = ir.messages[j];
            if (later.from === returning.participant || later.to === returning.participant) end = Math.max(end, j);
          }
        }
        returning.returned ??= i;
        const callSections = sectionsAt(returning.call);
        if (sectionsAt(i).every((key) => callSections.includes(key))) close(returning, end);
        else Object.assign(returning, { last: Math.max(returning.last ?? 0, end), working: false });
      }
    }
    // Activations left open by a conditional return follow what their participant does next.
    for (const a of open.filter((o) => o.last !== undefined && o !== returning)) {
      const sends = msg.from === a.participant;
      const receives = msg.to === a.participant;
      if ((sends && kind !== 'return') || (receives && kind === 'return')) a.working = true;
      if (a.working && (sends || receives)) a.last = Math.max(a.last, i);
      else if (receives && kind === 'sync' && !sends && i > a.last) close(a, a.last);
    }
    if (kind === 'sync' && msg.from !== msg.to) {
      const limit = Math.min(...blocks.filter((b) => b.start <= i && i <= b.end).map((b) => b.end), Infinity);
      open.push({ id: `act-${msg.id}`, participant: msg.to, caller: msg.from, call: i, limit, startY: messageY(msg.id) });
    }
  });
  for (const a of open) closed.push({ ...a, endY: a.last === undefined ? unansweredEnd(a) : messageY(ir.messages[a.last].id) });
  // Listed by first return, calls without one last, whenever each activation was settled.
  const activations = closed
    .sort((a, b) => (a.returned ?? Infinity) - (b.returned ?? Infinity))
    .map((a) => ({ id: a.id, participant: a.participant, startY: a.startY, endY: a.endY }));

  // Frames span the participants their messages touch, the notes attached to those
  // messages, and the rows from header to close.
  const byId = new Map(ir.messages.map((msg) => [msg.id, msg]));
  const frames = blocks.map((b) => {
    const xs = b.all.flatMap((id) => [participants.get(byId.get(id).from).centerX, participants.get(byId.get(id).to).centerX]);
    const inset = m.frameInset * (maxDepth - b.depth + 1);
    let left = Math.min(...xs) - m.participantWidth / 2 - inset;
    let right = Math.max(...xs) + m.participantWidth / 2 + inset;
    // The label of a self-message reaches further right than its loop: the frame holds it.
    for (const id of b.all) {
      const msg = byId.get(id);
      if (msg.from !== msg.to) continue;
      right = Math.max(right, participants.get(msg.from).centerX + selfLabelBox(msg.label, m).right + inset);
    }
    for (const note of notes) {
      // A note belongs to the frame of its message, and to every frame around the block it follows.
      const followed = blocks.find((x) => x.id === note.after);
      const inside = followed ? followed.id !== b.id && followed.all.length < b.all.length && b.all.includes(followed.all[0]) : b.all.includes(note.after);
      if (note.after === undefined || !inside) continue;
      const nb = noteBoxes.get(note.id);
      left = Math.min(left, nb.x - inset);
      right = Math.max(right, nb.x + nb.width + inset);
    }
    const openRow = rowOf('block-open', b.id);
    const closeRow = rows.find((r) => r.type === 'block-close' && r.block === b.id);
    const top = openRow.y - openRow.height / 2;
    const bottom = closeRow.y + closeRow.height / 2;
    const sections = b.sections.map((s, k) => {
      const rowY = k === 0 ? top : rows.find((r) => r.type === 'section' && r.block === b.id && r.section === k).y;
      return { label: s.label, y: rowY, width: textWidth(s.label) + 8, height: frameLabelHeight(s.label, m) };
    });
    return { id: b.id, x: left, y: top, width: right - left, height: bottom - top, tabWidth: sections[0].width, sections, depth: b.depth };
  });

  // Self-check: text boxes that still overlap become warnings.
  const boxes = [];
  for (const f of frames) {
    boxes.push({ what: `label of block "${f.id}"`, x: f.x, y: f.y, width: f.tabWidth + 12, height: f.sections[0].height });
    f.sections.slice(1).forEach((s, k) => boxes.push({ what: `section ${k + 1} label of block "${f.id}"`, x: f.x, y: s.y - s.height / 2, width: s.width + 12, height: s.height }));
  }
  for (const [id, b] of noteBoxes) boxes.push({ what: `note "${id}"`, ...b });
  for (const msg of ir.messages) {
    const from = participants.get(msg.from);
    const to = participants.get(msg.to);
    const h = m.labelHeight * lineCount(msg.label);
    if (msg.from === msg.to) {
      // Where the label is drawn: on the upper side of the loop, centred over its far side or beside the bar.
      const box = selfLabelBox(msg.label, m);
      boxes.push({ what: `label of message "${msg.id}"`, x: from.centerX + box.left, y: messageY(msg.id) - 10 - h / 2, width: box.width, height: h });
      continue;
    }
    const w = textWidth(msg.label);
    const mid = (from.centerX + to.centerX) / 2;
    boxes.push({ what: `label of message "${msg.id}"`, x: mid - w / 2, y: messageY(msg.id) - h - 2, width: w, height: h });
  }
  const warnings = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) {
        warnings.push({ path: '/', message: `layout: ${a.what} overlaps ${b.what}; shorten one of the labels or move the note` });
      }
    }
  }

  return { participants, headerHeight, rows, messageY, activations, frames, notes: noteBoxes, totalHeight, warnings, metrics: m };
}
