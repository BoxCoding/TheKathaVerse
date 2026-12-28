import { randomUUID } from 'node:crypto';
import { briefSchema, defaultChoices, snapshotSchema } from './contracts.ts';
import type { Brief, Choices, Shot, Snapshot } from './contracts.ts';

export const demoLabel = 'DEMO — storyboard/placeholder render';

export const pilotBrief = briefSchema.parse({
  title: 'Kal Se Aaya Phone',
  premise: 'On a rainy night, Arjun gets a call from his own number. Tomorrow’s Arjun warns him to pick up when his father calls. Arjun must decide what to do with the extra time the call gives him.',
  genre: 'Sci-fi thriller', format: 'vertical', durationMs: 60000, budgetMinor: 0, language: 'Hindi / Hinglish',
});

export const concepts = [
  ['Kal Se Aaya Phone', 'Sci-fi thriller', pilotBrief.premise],
  ['Room Number 309', 'Mystery', 'A night clerk finds an occupied room in a wing closed for renovation. A brass key in her pocket matches the lock.'],
  ['Aakhri Passenger', 'Drama', 'A bus conductor returns an unclaimed lunchbox to the final stop and meets the person who has been leaving it for him.'],
  ['Mera Humshakal', 'Sci-fi thriller', 'A dressmaker finds a second version of herself using her shop to leave repairs for strangers.'],
  ['Delhi 2050', 'Sci-fi thriller', 'A public cooling station runs out of power, and the engineer must choose whose building becomes its backup.'],
  ['Maa Ka Aakhri Voice Note', 'Drama', 'A voice note sends two estranged siblings on one last grocery errand together.'],
  ['Lift Ka 13va Floor', 'Horror', 'A lift goes past the roof every night at 12:13 and opens onto a corridor with a light somebody keeps leaving on.'],
  ['Meri Zindagi Ka Undo Button', 'Sci-fi thriller', 'A student can undo every mistake except the ones someone else witnessed.'],
  ['Ek Purani Photo Mein Mera Future', 'Mystery', 'A restorer finds her future handwriting on the back of an old family print.'],
  ['Woh Shehar Jahan Koi Jhooth Nahi Bol Sakta', 'Fantasy', 'A kid discovers that their town can keep a promise only if someone willingly tells a lie.'],
  ['Aakhri Dangal', 'Drama', 'An apprentice wrestler spends the morning of a final repairing the mat with his rival.'],
  ['Woh Medal Jo Kabhi Nahi Mila', 'Drama', 'A retired runner receives a medal engraved with a race she remembers losing.'],
  ['The Last Round', 'Mystery', 'A local boxer spots a pattern in the bell that would let him win a fight he has already promised to lose.'],
  ['Aakhri 10 Seconds', 'Sci-fi thriller', 'A substitute goalkeeper relives the same ten seconds and learns what the other players see.'],
  ['Coach Ka Aakhri Khiladi', 'Drama', 'A coach expecting one final student discovers that the young player has come to teach her a different game.'],
  ['Receipt No. 7', 'Mystery', 'A shopkeeper finds a receipt for a transaction due to occur after the store closes forever.'],
  ['Rain on the Roof', 'Drama', 'Two neighbors share the last dry patch of a leaking terrace and finally return a borrowed tool.'],
  ['Safed Darwaza', 'Fantasy', 'A locksmith can open anyone’s forgotten room, but nobody has ever opened hers.'],
  ['Khidki Ke Paar', 'Horror', 'A familiar silhouette across the courtyard repeats a gesture that the protagonist has yet to make.'],
  ['The Unsent Postcard', 'Drama', 'A teenager finds a postcard their grandmother addressed to a place they both have been avoiding.'],
] as const;

const pilotShots = [
  [1, 3, 'Own number', 'A phone vibrates on the sill. The saved label and incoming number match.', 'INT. ARJUN’S APARTMENT — NIGHT', 'Macro insert, locked', 'Cold window spill', null],
  [1, 5, 'The voice', 'Arjun holds the phone a few inches from his ear. He recognizes his breathing first.', 'INT. ARJUN’S APARTMENT — NIGHT', 'Tight profile, locked', 'Cold window spill', ['Future Arjun', 'Arjun… main tum hoon. Kal se bol raha hoon.', 'Arjun… it’s me. I’m calling from tomorrow.', 0.3, 3.6]],
  [2, 5, 'Disbelief', 'His thumb hangs over the end-call button.', 'INT. ARJUN’S APARTMENT — NIGHT', 'Close-up from behind shoulder', 'Cold window spill', ['Arjun', 'Kaun hai? Kya mazaak hai?', 'Who is this? Is this a joke?', 0.6, 2.1]],
  [2, 7, 'The warning', 'The caller gives him one instruction. The line cuts.', 'INT. ARJUN’S APARTMENT — NIGHT', 'Medium profile, slow push', 'Cold window spill', ['Future Arjun', 'Papa ka phone aayega. Iss baar utha lena.', 'Dad will call. Pick up this time.', 0.8, 3.2]],
  [3, 5, 'Papa is calling', 'The screen lights up again. This time the caller ID says Papa. Arjun answers.', 'INT. ARJUN’S APARTMENT — NIGHT', 'Insert into a reaction', 'Phone reflection', null],
  [4, 8, 'Something ordinary', 'Father holds his phone over a half-folded newspaper. His own room is warm.', 'INT. FATHER’S HOME — NIGHT', 'Medium three-quarter', 'Amber reading lamp', ['Father', 'Beta, busy toh nahi? Kuch nahi. Bas awaaz sunni thi.', 'Are you busy, son? It’s nothing. I just wanted to hear your voice.', 1, 5]],
  [4, 6, 'Make time', 'Arjun stands, still listening, with his jacket in reach.', 'INT. ARJUN’S APARTMENT — NIGHT', 'Waist-up handheld', 'Cold spill and practical', ['Arjun', 'Nahi, Papa. Batao.', 'No, Dad. Go ahead.', 1, 2.2]],
  [5, 5, 'Last recording', 'Alone again, he notices how quiet the apartment has become. His own number returns.', 'INT. ARJUN’S APARTMENT — NIGHT', 'Side profile, still', 'Practical lamp', null],
  [5, 8, 'Tomorrow’s regret', 'The earlier warning becomes an act of regret. Arjun reaches for his keys.', 'INT. ARJUN’S APARTMENT — NIGHT', 'Close-up to insert', 'Practical lamp', ['Future Arjun', 'Maine unka phone nahi uthaya tha. Kal se unki awaaz sirf recordings mein hai.', 'I didn’t pick up. From tomorrow, all I have is recordings of his voice.', 0.5, 6]],
  [6, 8, 'At the door', 'Match-cut the keys to the open door. Father takes a step back to let him in.', 'INT. FATHER’S HOME — NIGHT', 'Two-shot, hold', 'Warm door light', ['Arjun', 'Kuch nahi, Papa. Bas aapse milna tha.', 'It’s nothing, Dad. I just wanted to see you.', 2, 3.6]],
] as const;

const alternates = [
  [
    ['Own number', 'A phone vibrates on the sill. The saved label and incoming number match.', 'Arjun… main tum hoon.', 'A vibration against glass.', 'Recognizable visual information registers immediately.'],
    ['Dark reflection', 'Arjun’s reflection and the matching caller number share the glass.', 'Kaun hai?', 'Rain and a single vibration.', 'Connects his identity to the caller before the explanation.'],
    ['Nearly missed', 'His thumb approaches decline. The matching number makes him stop.', 'Arjun?', 'Vibration cuts against the rain.', 'The first decision echoes the final decision.'],
    ['Call in the dark', 'A screen lights his face before an insert reveals the matching number.', 'Sun rahe ho?', 'Lamp switch and phone pulse.', 'Sets the lonely mood before exposing the puzzle.'],
    ['The double take', 'He checks a handwritten note beside the phone. The last four digits match.', 'Yeh mera number hai.', 'Paper flick and room tone.', 'Makes the recognition practical and verifiable.'],
  ],
  [
    ['Papa is calling', 'The screen lights up again. This time the caller ID says Papa. Arjun answers.', 'Papa?', 'The second ring breaks a short silence.', 'The prediction happens without exposition.'],
    ['Same minute', 'The camera holds as the warning ends and Papa flashes up in the same minute.', 'Hello, Papa.', 'Cut from rain to the familiar ring.', 'The unbroken timing sharpens the confirmation.'],
    ['Across the cut', 'Cut to his father pressing call, then hold on Arjun’s surprise when he answers.', 'Beta?', 'A lamp click bridges both rooms.', 'Offers the father a point of view.'],
    ['Hand over speaker', 'Arjun silences the incoming ring with his palm, then chooses to answer.', 'Main sun raha hoon.', 'A muffled ring returns to clarity.', 'The action shows his hesitation.'],
    ['Regular caller', 'Papa calls from his saved contact. The ordinary display contrasts with the impossible call.', 'Haan, Papa.', 'A quieter familiar alert.', 'Grounds the supernatural event in routine.'],
  ],
  [
    ['Tomorrow’s regret', 'The earlier warning becomes an act of regret. Arjun reaches for his keys.', 'Kal se unki awaaz sirf recordings mein hai.', 'Room tone and a pause after the revelation.', 'Answers why tomorrow’s caller got involved.'],
    ['Saved hello', 'The caller plays one saved hello and stops it halfway. Arjun puts on his jacket.', 'Bas itna hi bacha hai.', 'A dry phone playback, then silence.', 'Gives loss a concrete audible object.'],
    ['Two calls', 'Arjun opens the call log and sees the two choices side by side.', 'Maine pehle nahi uthaya tha.', 'Arjun’s breathing under the call.', 'Makes the moment of agency visible.'],
    ['Against the clock', 'The caller struggles to finish. Arjun takes the keys before the call drops.', 'Bas jaa ke mil le.', 'One incomplete breath before the click.', 'Keeps the change in Arjun’s hands.'],
    ['No explanation', 'After hearing the regret, Arjun closes the recordings list and walks out.', 'Aaj awaaz sun le.', 'Keys and an intentional silence.', 'Lets the emotional purpose carry the ending.'],
  ],
] as const;

const endings = [
  { title: 'At the door', action: pilotShots[9][3], spoken: 'Kuch nahi, Papa. Bas aapse milna tha.', caption: 'It’s nothing, Dad. I just wanted to see you.' },
  { title: 'Two cups', action: 'Father sets out two steel cups. Arjun hangs his wet jacket beside his father’s.', spoken: 'Chai banaoge, Papa?', caption: 'Will you make some tea, Dad?' },
  { title: 'Stay a minute', action: 'Rather than cut to a journey, hold on Arjun pulling up a chair and keeping his father on the line.', spoken: 'Papa, do minute aur baat karoge?', caption: 'Dad, could we talk a little longer?' },
];

export const variants = [
  { title: 'The original call', approach: 'Follow Arjun and the shock of recognizing his own voice.' },
  { title: 'A light still on', approach: 'Give the father a short point-of-view beat before the first call.' },
  { title: 'Ordinary things', approach: 'Put more weight on the small gestures and familiar sounds that Arjun almost misses.' },
];

const palette = ['#27303c', '#293a3d', '#383345', '#534239'];
export function createSnapshot(brief: Brief, isPilot = false, choices: Choices = defaultChoices): Snapshot {
  const base = isPilot ? pilotShots : pilotShots.map(([scene, secs, title, , location, camera, light], i) => [
    scene, secs, i === 0 ? 'The first clue' : title,
    [
      'Isolate one visible detail from the brief that demands an immediate explanation.',
      'Show the protagonist noticing the anomaly in the situation.',
      'Hold on an attempt to explain the anomaly in ordinary terms.',
      'Use one physical detail to suggest that a decision has consequences.',
      'Reveal evidence that makes the first explanation impossible.',
      'Give the other character a quiet moment to make their goal legible.',
      'Show the protagonist begin to act on new information.',
      'Return to the object or detail from the first shot.',
      'Reveal why the opening clue mattered and show the protagonist choose.',
      'Allow one clear action to show what has changed.',
    ][i], location.includes('FATHER') ? 'INT. SECONDARY LOCATION — NIGHT' : 'INT. PRIMARY LOCATION — NIGHT',
    camera, light, null,
  ] as const);

  let baseMs = 0;
  let previousEnd = 0;
  const factor = brief.durationMs / 60000;
  const shots = base.map(([scene, seconds, title, action, location, camera, lighting, spoken], index) => {
    baseMs += seconds * 1000;
    const end = Math.round(baseMs * factor / 100) * 100;
    const durationMs = end - previousEnd;
    previousEnd = end;
    const line = spoken ? { speaker: spoken[0], spoken: spoken[1], caption: spoken[2],
      offsetMs: Math.round(spoken[3] * factor * 10) * 100, durationMs: Math.max(500, Math.floor(spoken[4] * factor * 10) * 100) } : null;
    const hookIndex = [0, 4, 8].indexOf(index);
    const alternate = isPilot && hookIndex >= 0 ? alternates[hookIndex][choices.hooks[hookIndex]] : null;
    const ending = isPilot && index === 9 ? endings[choices.ending] : null;
    const variantAction = isPilot && index === 5 && choices.variant > 0
      ? ['Father pauses over the call button and straightens the newspaper before dialing.', 'Father nudges a second teacup into place. He waits for Arjun to answer.'][choices.variant - 1]
      : action;
    return { id: randomUUID(), scene,
      title: ending?.title ?? alternate?.[0] ?? title,
      action: ending?.action ?? alternate?.[1] ?? variantAction,
      location: index === 9 && isPilot && choices.ending === 2 ? 'INT. ARJUN’S APARTMENT — NIGHT' : location,
      camera, lighting, durationMs, trimInMs: 0,
      line: line && ending ? { ...line, spoken: ending.spoken, caption: ending.caption } : line };
  });
  return snapshotSchema.parse({
    brief, choices, shots, mix: { dialogueLevel: 55, ambienceLevel: 30 },
    cast: isPilot ? [
      { name: 'Arjun', identity: 'Fictional adult son in his early thirties. Tired eyes, short dark hair, careful gestures. Future Arjun shares the same identity.', wardrobe: 'Charcoal knit sweater; rain jacket for departure.', voiceDirection: 'Natural mid-register Hindi, spare and conversational. Scarce breath on the future line.' },
      { name: 'Father', identity: 'Fictional older parent with silver at the temples, warmth in the eyes and an economical walk.', wardrobe: 'Maroon sweater and reading glasses.', voiceDirection: 'Warm conversational Hindi; give him space to hesitate before asking about dinner.' },
    ] : [
      { name: 'Lead', identity: 'Fictional lead character. Develop the identity and physical behavior from the supplied premise.', wardrobe: 'To be defined by owner.', voiceDirection: 'Cast and audition an authorized voice.' },
      { name: 'Supporting lead', identity: 'Fictional supporting character with an independent goal and a clear connection to the lead.', wardrobe: 'To be defined by owner.', voiceDirection: 'Cast and audition an authorized voice.' },
    ],
    metadata: { title: brief.title, description: brief.premise, synthetic: null, madeForKids: null },
  });
}

export function timeline(shots: Shot[]) {
  let cursor = 0;
  return shots.map((shot, index) => {
    const startMs = cursor;
    cursor += shot.durationMs;
    return { ...shot, index, startMs, endMs: cursor, color: palette[(shot.scene - 1) % palette.length] };
  });
}

export function hookPlan(snapshot: Snapshot, pilot: boolean) {
  const shots = timeline(snapshot.shots);
  const questions = pilot
    ? ['Who is calling from Arjun’s own number?', 'Can Arjun trust the prediction?', 'Why did his future self call?']
    : ['What does the first clue mean?', 'Which part of the original explanation no longer holds?', 'What is the choice the protagonist must make?'];
  const names = ['Opening', 'Escalation', 'Payoff'];
  return [0, 4, 8].map((originalIndex, index) => {
    const shot = (index === 2 ? shots.findLast((clip) => clip.scene === 5) : shots.find((clip) => clip.scene === [1, 3][index])) ?? shots[originalIndex] ?? shots.at(-1)!;
    const payoff = shots.findLast((clip) => clip.scene === [2, 5, 6][index]) ?? shots.at(-1)!;
    const current = snapshot.choices.hooks[index];
    const emotion = ['Intrigue', 'Unease', 'Tenderness'][index];
    return { number: index + 1, name: names[index], shot: shot.title, startMs: shot.startMs, endMs: shot.endMs,
      question: questions[index], payoff: payoff.title, payoffMs: payoff.startMs, emotion, current,
      alternatives: pilot ? alternates[index].map(([title, visual, dialogue, sound, rationale]) => ({
        title, visual, dialogue, sound, rationale, emotion, question: questions[index], payoff: payoff.title,
        startMs: shot.startMs, risk: index === 0 ? 'Keep the visual legible at phone size.' : 'Keep breathing room for the reveal.',
      })) : [] };
  });
}

export function review(snapshot: Snapshot, pilot: boolean) {
  const plan = hookPlan(snapshot, pilot);
  const total = snapshot.shots.reduce((sum, shot) => sum + shot.durationMs, 0);
  const issues: string[] = [];
  if (new Set(snapshot.shots.map((shot) => shot.id)).size !== snapshot.shots.length) issues.push('Shot IDs must be unique.');
  if (total > 600000 || total < 1000) issues.push('The cut must be between 1 second and 10 minutes.');
  if (!(plan[0].startMs < plan[1].startMs && plan[1].startMs < plan[2].startMs)) issues.push('The three hooks must play in narrative order.');
  for (const hook of plan) if (hook.payoffMs <= hook.startMs) issues.push(`Hook ${hook.number} must have a later payoff.`);
  for (const shot of snapshot.shots) {
    if (shot.line && (shot.line.offsetMs < shot.trimInMs || shot.line.offsetMs + shot.line.durationMs > shot.trimInMs + shot.durationMs)) {
      issues.push(`The dialogue window in “${shot.title}” falls outside its trim.`);
    }
  }
  const notes = [
    plan[0].startMs <= 3000 ? 'Opening begins within the first three seconds.' : 'Consider moving the opening clue earlier.',
    `Escalation lands at ${Math.round(plan[1].startMs * 100 / total)}% and payoff at ${Math.round(plan[2].startMs * 100 / total)}% of the current cut.`,
    pilot ? 'Tomorrow’s phone call operates as one intervention. The story leaves its mechanism unresolved and answers its emotional purpose when Arjun acts.' : 'Confirm the chosen reveal answers the question set up by your original premise.',
    'Dialogue windows are planning estimates. Review performances, pronunciation, lip sync and timing against recorded takes.',
  ];
  return { kind: 'Deterministic timing and story checklist', issues, notes, durationMs: total,
    releaseBlockers: ['The selected media is placeholder footage.', 'Obtain performance, rights and disclosure review on actual footage.'] };
}

export const availableVariants = { variants, endings: endings.map(({ title, action }) => ({ title, action })) };
