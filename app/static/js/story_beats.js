// Story beats: helper cards beside the script for telling a better story.
//
// A card is one idea (a hook, a setback, a payoff) with a question to answer
// and an example. Using a card writes a line into the section, `// Beat: Setback`,
// the same way a tag is a line, so the script stays the one record and the
// outline can show the story's shape. A story shape is a short list of beats
// in order; the panel says which of them the script has and offers the card
// for the one that is missing nearest to where you are writing.
//
// Fetched when the Story panel is first opened (loadStoryBeats in
// script_outline.js), so the project page does not pay for it on every visit.
// The first half is plain rules, shared with the tests; the second half is the
// panel.

const STORY_GROUPS = { opening: 'Opening', character: 'Character', conflict: 'Conflict', middle: 'Middle', ending: 'Ending' };

// `example` is for a maker or tutorial video, `film` for a drama. `missing`
// is said when the chosen shape wants the beat and the script has none.
const STORY_CARDS = [
    { name: 'Hook', group: 'opening',
        question: 'What do you promise in the first 15 seconds, and why would someone stay for it?',
        example: '“What if a robot arm could pass you a biscuit, for under twenty pounds? By the end of this video yours will.”',
        film: 'Open on the one picture that makes us ask what happened here.',
        missing: 'There is no hook yet. Say what the viewer gets, before anything else.' },
    { name: 'Open loop', group: 'opening',
        question: 'What question can you raise now and only answer near the end?',
        example: '“One of these four servos is about to ruin my afternoon. I’ll show you which, and why, later on.”',
        film: 'A locked drawer in scene one that nobody opens until the last act.' },
    { name: 'Stakes', group: 'opening',
        question: 'Why does this matter, and what is lost if it does not work?',
        example: '“Most arm kits cost over a hundred pounds and hide how they work. This one you can understand in an afternoon.”',
        film: 'If she misses the train, the letter arrives before she does.',
        missing: 'Nothing is at stake yet. Say why it matters before you start building.' },
    { name: 'Your arc', group: 'character',
        question: 'Where do you start, what do you want, and how are you different at the end?',
        example: 'Start: “I have never soldered anything.” End: “I fixed a joint on camera and it held.”',
        film: 'She begins by hiding the mistake and ends by owning it in front of everyone.' },
    { name: 'The viewer as hero', group: 'character',
        question: 'Who is watching, what do they want, and what will they be able to do afterwards?',
        example: '“If you have a Pico in a drawer and no idea what to do with it, this is for you.”',
        film: 'Give the audience someone whose want they share in the first minute.' },
    { name: 'Want and need', group: 'character',
        question: 'What does the character chase, and what do they really need instead?',
        example: 'You wanted a faster build. You needed to understand why the slow way works.',
        film: 'He wants the promotion. He needs to stop measuring himself against his brother.' },
    { name: 'Attempt', group: 'conflict',
        question: 'What is the first thing you try, and what do you expect to happen?',
        example: '“The obvious way is to power all four servos from the Pico. Let’s try it.”',
        film: 'She asks politely first, sure that will be enough.' },
    { name: 'Setback', group: 'conflict',
        question: 'What went wrong the first time, and what did it cost you?',
        example: '“The arm twitched, then the Pico reset. Four servos pull more current than USB can give.”',
        film: 'The door she counted on is already locked from the other side.',
        missing: 'Nothing goes wrong yet. A setback is what makes the payoff feel earned.' },
    { name: 'Turning point', group: 'conflict',
        question: 'What did you learn or change that made it work?',
        example: '“A separate five volt supply for the servos, and one shared ground. That is the whole fix.”',
        film: 'He stops arguing and hands over the keys.',
        missing: 'There is no turning point yet. Show the moment the problem gives way.' },
    { name: 'Payoff', group: 'ending',
        question: 'Where do we see the promise from the hook kept, on screen?',
        example: '“And there it is. One biscuit, delivered by a robot you built yourself.”',
        film: 'The drawer opens, and it holds what we feared and hoped for.',
        missing: 'The promise is never paid off. End on the thing working.' },
    { name: 'Next step', group: 'ending',
        question: 'What is the one thing the viewer should do or watch next?',
        example: '“Next week we teach it to see. The link is on screen now.”',
        film: 'Leave one door open for what these people do tomorrow.' },
    // Before and after
    { name: 'After', group: 'opening',
        question: 'What does the finished thing look like, shown before you explain anything?',
        example: 'Ten seconds of the tidy desk, cables gone, before a word about how.',
        film: 'Begin at the wedding, then go back a year.',
        missing: 'Show the end result first. It is the reason to keep watching.' },
    { name: 'Before', group: 'opening',
        question: 'What was it like before, in a way the viewer will recognise?',
        example: '“This was my desk in March. I could not find the soldering iron for a week.”',
        film: 'The same kitchen, a year earlier, with one more chair at the table.',
        missing: 'There is no before yet. Without it the after has nothing to beat.' },
    { name: 'The change', group: 'middle',
        question: 'What single decision turned the before into the after?',
        example: '“I stopped buying storage and started throwing parts away.”',
        film: 'The afternoon she decides not to go back.',
        missing: 'Name the one change. It is the idea people will take away.' },
    { name: 'How', group: 'middle',
        question: 'What are the steps, in the order someone else could follow?',
        example: 'Three steps on screen: sort, label, mount.',
        film: 'The work itself, shown plainly, one piece at a time.',
        missing: 'The steps are missing. Show how, so the viewer can do it too.' },
    // Three acts
    { name: 'Set-up', group: 'opening',
        question: 'Who is this, where are we, and what is normal for them?',
        example: 'Your bench on an ordinary evening, and the project that has sat unfinished.',
        film: 'A night porter, a quiet hotel, and the routine he has kept for years.',
        missing: 'There is no set-up yet. Show what normal looks like first.' },
    { name: 'Inciting moment', group: 'opening',
        question: 'What happens that means things cannot stay as they were?',
        example: 'A viewer’s comment: “Bet you can’t make it walk.”',
        film: 'A guest checks in under the name of a man who died there.',
        missing: 'Nothing sets the story going yet. What breaks the routine?' },
    { name: 'Midpoint', group: 'middle',
        question: 'What changes halfway that raises the stakes or turns the goal around?',
        example: 'It walks, but only backwards, and now you want to know why.',
        film: 'He learns the guest came looking for him.',
        missing: 'The middle has no turn. Change the goal or raise the stakes halfway.' },
    { name: 'Crisis', group: 'conflict',
        question: 'What is the worst moment, when it looks as if it will fail?',
        example: 'The last spare servo strips its gears the night before filming.',
        film: 'He has the proof and nobody left to show it to.',
        missing: 'There is no low point yet. Let it nearly fail before it works.' },
    { name: 'Resolution', group: 'ending',
        question: 'How does it end, and what is the new normal?',
        example: 'It walks across the bench, and the comment gets its reply.',
        film: 'The same desk at dawn, and a different man behind it.',
        missing: 'The story does not resolve yet. Show how things stand at the end.' },
    // Question and answer
    { name: 'Question', group: 'opening',
        question: 'What one question does this video answer, in the viewer’s own words?',
        example: '“Why do cheap servos jitter?”',
        film: 'What did she see from the window that night?',
        missing: 'Ask the question first, the way a viewer would type it.' },
    { name: 'First answer', group: 'middle',
        question: 'What is the answer most people give, and where does it fall short?',
        example: '“People say it is bad code. It is not, and here is the test that shows it.”',
        film: 'The version everyone in the village already believes.',
        missing: 'Start with the common answer, so you can show why it falls short.' },
    { name: 'Better answer', group: 'middle',
        question: 'What gets closer to the truth, and what does it still leave out?',
        example: '“A capacitor helps. Watch the trace. But it still twitches under load.”',
        film: 'What the neighbour saw, which fits better and still leaves a gap.',
        missing: 'Add a better answer between the common one and the real one.' },
    { name: 'Real answer', group: 'ending',
        question: 'What is the real answer, and how can the viewer check it themselves?',
        example: '“The supply sags. Measure yours with a meter and you will see the same dip.”',
        film: 'What really happened, shown and not told.',
        missing: 'The real answer is missing. Give it, and a way to check it.' },
    // Third time lucky
    { name: 'The goal', group: 'opening',
        question: 'What exactly are you trying to do, and how will we know it worked?',
        example: '“The arm has to lift a full mug and put it down without spilling. That is the whole test.”',
        film: 'He has to get the piano up four flights before the landlord comes back.',
        missing: 'Say what you are going for, and what counts as done.' },
    { name: 'First try', group: 'conflict',
        question: 'What is the obvious way to do it, and how does it fail?',
        example: '“Cardboard is free and quick to cut. It folded the moment the mug left the table.”',
        film: 'They push. The piano jams on the first landing.',
        missing: 'Show the first try, even though it fails. That is where the viewer starts too.' },
    { name: 'Second try', group: 'conflict',
        question: 'What did you change, and why was it still not enough?',
        example: '“Plywood held the weight, but now the servo stalls. Stronger arm, same weak motor.”',
        film: 'Ropes this time. The banister gives way.',
        missing: 'A second try that nearly works makes the third one matter.' },
    { name: 'What changed', group: 'middle',
        question: 'What did the two failures teach you that you could not have guessed?',
        example: '“Both times the load sat too far from the pivot. Move the servo, not the material.”',
        film: 'She stops lifting and looks at the window instead of the stairs.',
        missing: 'Say what you understood after failing twice. It is the point of the video.' },
    { name: 'It works', group: 'ending',
        question: 'What does the win look like, in one clear shot?',
        example: '“One full mug, up, across and down. Not a drop.”',
        film: 'The piano swings in through the window as the landlord’s car pulls up.',
        missing: 'Show it working, plainly, with the same test you set at the start.' },
    // How it works
    { name: 'The whole thing', group: 'opening',
        question: 'What does it do when it is working, before we look inside?',
        example: '“Press the button and the lid opens in half a second. Here it is at full speed.”',
        film: 'The shop on an ordinary morning, before we meet anyone who works there.',
        missing: 'Show the whole thing working first, so the parts have somewhere to belong.' },
    { name: 'Take it apart', group: 'middle',
        question: 'What are the three or four parts that matter, and what does each one do?',
        example: '“A servo, a spring, a latch and a tiny switch. That is everything in the box.”',
        film: 'One by one we meet the people who keep the place running.',
        missing: 'Name the parts. Three or four is enough.' },
    { name: 'The clever part', group: 'middle',
        question: 'Which one idea makes the rest work, and how would you show it?',
        example: '“The spring does the opening. The servo only lets go of the latch, which is why it is so fast.”',
        film: 'The quiet one in the back room turns out to hold it all together.',
        missing: 'There is no clever part yet. Pick the one idea worth remembering.' },
    { name: 'Back together', group: 'middle',
        question: 'How do the parts work as one, now that we know them?',
        example: '“Button, switch, servo, latch, spring, lid. Watch it again, slowly this time.”',
        film: 'The same morning again, and now we see who does what.',
        missing: 'Put it back together and run it once more, slowly.' },
    { name: 'Try it', group: 'ending',
        question: 'What can the viewer do today to see it for themselves?',
        example: '“Hold a ruler off the edge of a desk and let go. Same spring, same idea.”',
        film: 'She hands the keys to the newcomer and steps back.',
        missing: 'Give the viewer something small to try.' },
    // Myth or fact
    { name: 'The claim', group: 'opening',
        question: 'What does everyone say, in the words they use?',
        example: '“You must never power a servo from a Pico. Every forum says so.”',
        film: 'Everyone in town knows the old mill is cursed.',
        missing: 'State the claim first, the way people repeat it.' },
    { name: 'Why we believe it', group: 'middle',
        question: 'Where does the claim come from, and what part of it sounds right?',
        example: '“It comes from a real problem. A stalled servo can pull more than the pin can give.”',
        film: 'Three accidents in ten years, and a story that fits them.',
        missing: 'Be fair to the claim. Say why sensible people believe it.' },
    { name: 'The test', group: 'conflict',
        question: 'What fair test would settle it, and what could prove you wrong?',
        example: '“One servo, one meter, three loads. If the Pico resets even once, the forums are right.”',
        film: 'She spends a night in the mill with a lamp and a notebook.',
        missing: 'There is no test yet. Set one that could go either way.' },
    { name: 'The result', group: 'middle',
        question: 'What happened, shown plainly, with the numbers on screen?',
        example: '“No load: fine. Light load: fine. Stalled: the Pico reset in two seconds.”',
        film: 'Morning. She walks out, and what she found is in her hand.',
        missing: 'Show the result of the test before you explain it.' },
    { name: 'What is true', group: 'ending',
        question: 'What should people say instead, in one sentence they can repeat?',
        example: '“One small servo is fine. Anything that can stall needs its own supply.”',
        film: 'Not a curse. A loose beam, and a town that preferred the story.',
        missing: 'Finish with what is true, short enough to repeat.' },
    // Head to head
    { name: 'The contenders', group: 'opening',
        question: 'Who is in the ring, and why these two?',
        example: '“A four pound Pico and a fifteen pound Zero. Both claim to be the one to start with.”',
        film: 'Two bakers, one street, one prize.',
        missing: 'Introduce the contenders and say why it is a fair fight.' },
    { name: 'The tests', group: 'opening',
        question: 'What will you compare, and why do those things matter to the viewer?',
        example: '“Time to first blink, battery life and what happens when you wire it wrong.”',
        film: 'The judge reads out the three things she will taste for.',
        missing: 'Say what you are testing before you test it.' },
    { name: 'Round by round', group: 'middle',
        question: 'Who wins each test, and by how much?',
        example: '“Round one, first blink. Pico: forty seconds. Zero: six minutes, most of it booting.”',
        film: 'Bread, then pastry, then the cake nobody has practised.',
        missing: 'Take the tests one at a time and call a winner for each.' },
    { name: 'The surprise', group: 'conflict',
        question: 'What result did you not expect, and what does it change?',
        example: '“I was sure the Zero would win on battery. It lasted a third as long.”',
        film: 'The favourite’s oven fails, and the rival lends hers.',
        missing: 'Find the result that surprised you. It is the reason to watch to the end.' },
    { name: 'Verdict', group: 'ending',
        question: 'Which would you pick, for whom, and what would change your mind?',
        example: '“For a first project, the Pico. If you need a screen and Wi-Fi on day one, the Zero.”',
        film: 'The judge gives the prize, and says why out loud.',
        missing: 'Give a verdict. Say who each one is right for.' },
    // Against the clock
    { name: 'The dare', group: 'opening',
        question: 'What is the challenge, in one breath?',
        example: '“A working robot arm from an empty desk, in one hour.”',
        film: 'Get the cake across the city before the candles are lit.',
        missing: 'Say the dare in one sentence.' },
    { name: 'The rules', group: 'opening',
        question: 'What is allowed, what is not, and what happens if you fail?',
        example: '“Only parts already in the drawer. No pausing the clock. If it fails, I do it again live.”',
        film: 'No car, no phone, and the box must stay upright.',
        missing: 'Set the rules, so the viewer can tell when you are in trouble.' },
    { name: 'Halfway check', group: 'middle',
        question: 'Where are you at half time, and are you ahead or behind?',
        example: '“Thirty minutes gone. The frame is done, nothing is wired. I am behind.”',
        film: 'The bridge is closed, and it is already four o’clock.',
        missing: 'Stop at half time and say how it is going.' },
    { name: 'Final push', group: 'conflict',
        question: 'What goes wrong near the end, and what do you give up to finish?',
        example: '“Five minutes left and the gripper will not close. I am taping it shut.”',
        film: 'She runs the last street with the box held over her head.',
        missing: 'Show the scramble at the end. It is what the clock is for.' },
    { name: 'The buzzer', group: 'ending',
        question: 'Did you make it, and what would you do differently?',
        example: '“Fifty nine minutes. It lifts, it wobbles, and next time I wire first.”',
        film: 'The door opens as the first candle is lit.',
        missing: 'End on the clock. Did you make it or not?' },
    // There and back
    { name: 'Setting off', group: 'opening',
        question: 'Where do you start, and what makes you leave?',
        example: '“I have only ever used kits. Today I am designing my own board.”',
        film: 'She locks the shop for the first time in twenty years.',
        missing: 'Show where you start and why you are leaving it.' },
    { name: 'First obstacle', group: 'conflict',
        question: 'What is the first thing that shows this will be harder than you thought?',
        example: '“The design software wants a footprint for every part. I do not know what a footprint is.”',
        film: 'The only bus left an hour ago.',
        missing: 'Put something in the way early.' },
    { name: 'Low point', group: 'conflict',
        question: 'When did you most want to stop, and what kept you going?',
        example: '“The boards arrived with the connector backwards. Five of them. Two weeks of waiting.”',
        film: 'Alone at the station, the letter soaked through.',
        missing: 'There is no low point yet. Say when you nearly gave up.' },
    { name: 'Arrival', group: 'ending',
        question: 'What does getting there look like, and is it what you expected?',
        example: '“Version three lights up. It is uglier than a kit and I like it more.”',
        film: 'The house is smaller than she remembered.',
        missing: 'Show the arrival. Say whether it was what you hoped for.' },
    { name: 'Coming home', group: 'ending',
        question: 'What is different about you, now that you are back where you started?',
        example: '“I opened a kit yesterday and read the schematic first. I never used to.”',
        film: 'She opens the shop again, and moves the counter to the window.',
        missing: 'Come back to where you started and show what has changed.' },
    // The big reveal
    { name: 'Tease', group: 'opening',
        question: 'What can you show of the end without giving it away?',
        example: '“Under this cloth is the strangest thing I have built. First, how it started.”',
        film: 'A crowd looks up at something we cannot see.',
        missing: 'Tease the reveal at the start, and keep it covered.' },
    { name: 'Hints', group: 'middle',
        question: 'What two or three clues can the viewer collect along the way?',
        example: '“It needs forty LEDs, a fan, and a part I had to order from a clock maker.”',
        film: 'Paint on his sleeve. A key that fits no door in the house.',
        missing: 'Leave hints, so the reveal feels fair when it comes.' },
    { name: 'False lead', group: 'conflict',
        question: 'What will the viewer guess, and how do you let them think they are right?',
        example: '“Yes, it spins. No, it is not a fan.”',
        film: 'Everything points to the brother.',
        missing: 'Let the viewer guess wrong once before the reveal.' },
    { name: 'Reveal', group: 'ending',
        question: 'How do you show it, in one shot, with no talking over it?',
        example: 'Pull the cloth. Hold the shot for three seconds before you say a word.',
        film: 'The cloth comes off, and we see their faces before we see the thing.',
        missing: 'The reveal is missing. Show it, and let it breathe.' },
    { name: 'What it means', group: 'ending',
        question: 'Now that they have seen it, what should the viewer understand or do?',
        example: '“It is a clock that draws the time in the air. Here is how you could build one.”',
        film: 'He was painting her portrait all along.',
        missing: 'After the reveal, say what it means.' },
    // What I got wrong
    { name: 'What I believed', group: 'opening',
        question: 'What were you sure of, and why did it seem sensible?',
        example: '“For years I told people to start with the biggest board they could afford.”',
        film: 'He was certain the fastest runner should go first.',
        missing: 'Start with what you believed, and make it sound reasonable.' },
    { name: 'The mistake', group: 'conflict',
        question: 'What did you actually do, in plain words, with no excuses?',
        example: '“I recommended a board that needed three other things to work, and did not say so.”',
        film: 'He sends her out first, and she is spent by the second lap.',
        missing: 'Name the mistake plainly.' },
    { name: 'The cost', group: 'conflict',
        question: 'What did it cost, and who paid for it?',
        example: '“Dozens of you bought it and got stuck on day one. Some of you gave up.”',
        film: 'The team loses by a second, and nobody looks at him.',
        missing: 'Say what the mistake cost. Without it there is no reason to listen.' },
    { name: 'The lesson', group: 'middle',
        question: 'What do you understand now that you did not then?',
        example: '“A first project should work in ten minutes. Everything else can wait.”',
        film: 'The fastest runner is the one you save for last.',
        missing: 'Draw the lesson out in one sentence.' },
    { name: 'Do this instead', group: 'ending',
        question: 'What should the viewer do differently, starting today?',
        example: '“Buy the small board, blink one light, then decide what you need.”',
        film: 'Next season he asks the team to set the order.',
        missing: 'Finish with what to do instead.' },
];

// The kinds of video the gallery sorts the shapes by
const STORY_KINDS = ['Builds', 'Explainers', 'Reviews', 'Challenges', 'Stories'];

const STORY_SHAPES = [
    { id: 'problem', name: 'Problem, attempt, setback, fix', kind: 'Builds', about: 'The setback is the story. Best for builds and tutorials.',
        beats: ['Hook', 'Stakes', 'Setback', 'Turning point', 'Payoff'] },
    { id: 'third-time', name: 'Third time lucky', kind: 'Builds', about: 'Two honest failures make the third try worth watching.',
        beats: ['The goal', 'First try', 'Second try', 'What changed', 'It works'] },
    { id: 'before-after', name: 'Before and after', kind: 'Builds', about: 'Show the end result first, then how you got there.',
        beats: ['After', 'Before', 'The change', 'How', 'Payoff'] },
    { id: 'how-it-works', name: 'How it works', kind: 'Explainers', about: 'Take one thing apart, find the clever bit, put it back.',
        beats: ['The whole thing', 'Take it apart', 'The clever part', 'Back together', 'Try it'] },
    { id: 'question', name: 'Question and answer', kind: 'Explainers', about: 'One question and three attempts at an answer.',
        beats: ['Question', 'First answer', 'Better answer', 'Real answer'] },
    { id: 'myth', name: 'Myth or fact', kind: 'Explainers', about: 'Take a claim everyone repeats and put it to the test.',
        beats: ['The claim', 'Why we believe it', 'The test', 'The result', 'What is true'] },
    { id: 'head-to-head', name: 'Head to head', kind: 'Reviews', about: 'Two contenders, fair tests and a verdict you stand behind.',
        beats: ['The contenders', 'The tests', 'Round by round', 'The surprise', 'Verdict'] },
    { id: 'clock', name: 'Against the clock', kind: 'Challenges', about: 'A dare with rules and a deadline. Will it be done in time?',
        beats: ['The dare', 'The rules', 'Halfway check', 'Final push', 'The buzzer'] },
    { id: 'three-acts', name: 'Three acts', kind: 'Stories', about: 'Set up, confront, resolve. For films and sketches.',
        beats: ['Set-up', 'Inciting moment', 'Midpoint', 'Crisis', 'Resolution'] },
    { id: 'there-and-back', name: 'There and back', kind: 'Stories', about: 'Leave the familiar, hit a low point, come home changed.',
        beats: ['Setting off', 'First obstacle', 'Low point', 'Arrival', 'Coming home'] },
    { id: 'reveal', name: 'The big reveal', kind: 'Stories', about: 'Hold one thing back, drop hints, then lift the cloth.',
        beats: ['Tease', 'Hints', 'False lead', 'Reveal', 'What it means'] },
    { id: 'got-wrong', name: 'What I got wrong', kind: 'Stories', about: 'Own a mistake and hand the viewer the lesson.',
        beats: ['What I believed', 'The mistake', 'The cost', 'The lesson', 'Do this instead'] },
];

// The four the panel lists; the rest are in the gallery
const STORY_PANEL_SHAPES = ['problem', 'before-after', 'three-acts', 'question'];

const BEAT_LINE = /^\s*\/\/\s*beats?\s*:\s*(.+?)\s*$/i;
const SECTION_LINE = /^\s*###(?!#)\s*(.*?)\s*$/;

function beatKey(name) {
    return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function storyCard(name) {
    const key = beatKey(name);
    return STORY_CARDS.find(card => beatKey(card.name) === key) || null;
}

function storyShape(id) {
    return STORY_SHAPES.find(shape => shape.id === id) || null;
}

// A film opens with the three acts; everything else with the maker's shape
function defaultStoryShape(style) {
    return style === 'film' ? 'three-acts' : 'problem';
}

// What the gallery says about a shape when it is opened: the promise in one
// line, the idea, where it fits, a step for each beat with two questions to
// answer, a tip, and the shapes that go well with it. `steps` follow `beats`.
const STORY_SHAPE_DETAIL = {
    problem: {
        promise: 'Let the thing that went wrong carry the video, so the fix feels earned.',
        idea: 'A build that works first time is a manual. A build that fights back is a story. Promise the result, say why it matters, then show the moment it failed and what you learned getting past it. Viewers stay for the fix because they watched it break.',
        good: 'Builds, repairs and tutorials where something really did go wrong.',
        less: 'Reviews and comparisons. Try Head to head.',
        steps: [
            ['Promise the finished thing in one breath.', 'What will the viewer have, or know, by the end?', 'Can you show it working for two seconds before you explain?'],
            ['Say why it is worth their time.', 'What does this cost or take if they do it the usual way?', 'Who is this for, and what are they stuck on?'],
            ['Show the moment it went wrong.', 'What did you expect to happen, and what happened instead?', 'What did it cost you: time, parts, pride?'],
            ['Show what you worked out.', 'What one thing did you change?', 'How would the viewer spot the same problem on their own bench?'],
            ['Keep the promise from the hook.', 'Does the last shot answer the first one?', 'What should they build or try next?'],
        ],
        tip: 'Film the failure when it happens. A setback acted out afterwards never looks as honest as the real one.',
        pairs: ['third-time', 'got-wrong'],
    },
    'third-time': {
        promise: 'Fail twice in front of the viewer, so the third try is worth waiting for.',
        idea: 'One failure is bad luck. Two is a pattern, and a pattern makes people lean in to see what breaks it. Each try should teach something the next one uses, so the win at the end is plainly the sum of the two losses.',
        good: 'Builds and experiments where you really did need several goes.',
        less: 'Anything that worked first time. Do not invent failures; try How it works.',
        steps: [
            ['Set one clear test that decides it.', 'What exactly has to happen for this to count as working?', 'Can the viewer see that test in a single shot?'],
            ['Do the obvious thing and let it fail.', 'What would most people try first?', 'What did the failure show you that you did not know?'],
            ['Change one thing and nearly get there.', 'What did you change, and why that?', 'How close did it come, and what was still wrong?'],
            ['Say what the two failures had in common.', 'What did both tries get wrong for the same reason?', 'Could you say it in one sentence a beginner would follow?'],
            ['Run the same test again and pass it.', 'Is it the very same test as at the start?', 'What would you do first if you began again?'],
        ],
        tip: 'Keep the test identical all three times. If the goalposts move, the win does not count.',
        pairs: ['problem', 'clock'],
    },
    'before-after': {
        promise: 'Show where you ended up first, then make them want to know how.',
        idea: 'The finished thing is your best picture, so spend it early. Then step back to the mess it came from, name the one change that mattered, and walk through how. The viewer already knows it is worth it, so they will sit through the detail.',
        good: 'Makeovers, upgrades, restorations and anything with a clear visual difference.',
        less: 'Projects where the result is not much to look at. Try Problem, attempt, setback, fix.',
        steps: [
            ['Open on the finished result.', 'What is the single best shot of it?', 'What will the viewer want to ask the moment they see it?'],
            ['Go back to how it was.', 'What was wrong with it, in a way the camera can show?', 'Can you frame it the same way as the after shot?'],
            ['Name the one change that made the difference.', 'If you could keep only one thing you did, which would it be?', 'Why did that matter more than the rest?'],
            ['Walk through how you did it.', 'Which steps does the viewer need, and which can you skip?', 'Where is someone most likely to go wrong?'],
            ['Return to the result, now that they know what is in it.', 'What can they notice now that they could not at the start?', 'What would it take for them to do the same?'],
        ],
        tip: 'Shoot the before from a spot you can find again. Matching the two frames does most of the storytelling for you.',
        pairs: ['problem', 'reveal'],
    },
    'how-it-works': {
        promise: 'Take one thing apart until the viewer finds the clever idea inside it.',
        idea: 'People enjoy the moment something stops being magic. Show it working, open it up, give each part a job, and then slow down for the one idea that makes the rest make sense. Put it back together and the viewer sees it differently.',
        good: 'Explainers about a mechanism, a circuit, a piece of code or a tool.',
        less: 'Subjects with no single clever idea. Try Question and answer.',
        steps: [
            ['Show it doing its job at full speed.', 'What does it do that looks harder than it is?', 'What would a curious person ask on seeing it?'],
            ['Open it up and name the parts.', 'Which three or four parts matter?', 'What is each one for, in a few plain words?'],
            ['Slow down for the idea that makes it work.', 'Which part surprised you when you first understood it?', 'What everyday thing works the same way?'],
            ['Put it back and run it again, slowly.', 'Can the viewer now say what happens at each stage?', 'What do they notice that they missed the first time?'],
            ['Hand them something to try.', 'What is the smallest version they could make or test today?', 'What should they change to see the idea at work?'],
        ],
        tip: 'Pick one clever part and let the others be ordinary. Three clever parts is a lecture.',
        pairs: ['question', 'myth'],
    },
    question: {
        promise: 'Ask the question your viewer typed, then earn the real answer in three steps.',
        idea: 'Start with the question in their words. Give the answer everyone gives and show where it falls short, then a better one that still leaves a gap, and only then the real one. Each wrong answer makes the right one easier to believe.',
        good: 'Explainers that answer one searchable question.',
        less: 'Topics with a simple, one-line answer. Just give it.',
        steps: [
            ['Put the question the way people ask it.', 'What would someone type into a search box?', 'Why does it matter to them today?'],
            ['Give the common answer and test it.', 'What do most people say?', 'What can you show that it does not explain?'],
            ['Offer something closer to the truth.', 'What does this answer get right that the first did not?', 'What does it still leave out?'],
            ['Give the real answer and a way to check it.', 'Can you say it in one sentence?', 'What could the viewer measure or try to see it for themselves?'],
        ],
        tip: 'Be fair to the first answer. If it sounds silly, nobody watching will feel it was ever theirs.',
        pairs: ['myth', 'how-it-works'],
    },
    myth: {
        promise: 'Take a claim everyone repeats and let a fair test decide it.',
        idea: 'A claim people already believe comes with an audience. Say it the way they say it, give it its due, then set a test that could go either way and show what happens. The value is in a result the viewer can repeat, not in being contrary.',
        good: 'Common advice, forum wisdom and rules of thumb you can actually test.',
        less: 'Claims you cannot test on camera. Try Question and answer.',
        steps: [
            ['State the claim in the words people use.', 'Where have you heard it most?', 'Did you believe it yourself?'],
            ['Say why sensible people believe it.', 'What real problem does it come from?', 'When is it good advice?'],
            ['Set a test that could prove you wrong.', 'What result would mean the claim is right?', 'What will you hold the same so the test is fair?'],
            ['Show what happened, before you explain it.', 'Can the numbers or the picture speak first?', 'Did anything surprise you?'],
            ['Say what people should say instead.', 'What is the one-sentence version of the truth?', 'When does the old advice still hold?'],
        ],
        tip: 'Decide what would change your mind before you run the test, and say it on camera.',
        pairs: ['question', 'head-to-head'],
    },
    'head-to-head': {
        promise: 'Put two contenders through the same tests and give a verdict you would stand behind.',
        idea: 'A comparison is a contest, and a contest needs rules. Introduce both sides fairly, say what you will test and why it matters, score each round, and watch for the result you did not expect. End by saying who each one is right for.',
        good: 'Reviews and comparisons of two or three things.',
        less: 'A single product. Try Before and after, or How it works.',
        steps: [
            ['Introduce the contenders and why these two.', 'What do they claim in common?', 'Why would someone be torn between them?'],
            ['Say what you will test, and why.', 'Which three things matter most to the viewer?', 'How will you keep each test fair to both?'],
            ['Take the tests one at a time.', 'Who wins each round, and by how much?', 'Can you show the difference and not only say it?'],
            ['Find the result you did not expect.', 'Which round went the other way from your guess?', 'Does it change who you would recommend to?'],
            ['Give a verdict, and say who it is for.', 'Which would you buy with your own money?', 'Who should pick the other one, and why?'],
        ],
        tip: 'Write down your guess for each round before you test. The rounds you got wrong are the ones worth showing.',
        pairs: ['myth', 'clock'],
    },
    clock: {
        promise: 'Set a dare with rules and a deadline, and let the clock do the storytelling.',
        idea: 'A deadline gives every shot a reason to exist. Say the dare in one breath, set rules that can hurt you, check in halfway so the viewer knows whether to worry, and let the last stretch be a scramble. Finish on the clock, win or lose.',
        good: 'Challenges, speed builds and anything with a real time limit.',
        less: 'Careful, detailed work where rushing would spoil the result.',
        steps: [
            ['Say the dare in one sentence.', 'What has to be done, and by when?', 'Why is that hard?'],
            ['Set the rules, and what failing costs.', 'What are you not allowed to do?', 'What happens if you miss?'],
            ['Stop at half time and take stock.', 'Are you ahead or behind?', 'What is worrying you most?'],
            ['Show the scramble near the end.', 'What went wrong with minutes left?', 'What did you give up to finish?'],
            ['End on the clock.', 'Did you make it?', 'What would you do differently next time?'],
        ],
        tip: 'Keep a clock in the shot. The viewer should never have to wonder how long is left.',
        pairs: ['third-time', 'head-to-head'],
    },
    'three-acts': {
        promise: 'Set it up, make it hard, and resolve it: the shape most stories already have.',
        idea: 'Meet someone who wants something. Something happens that means they cannot stay as they are. The middle raises the cost, a turn at the midpoint changes what the story is about, the worst moment forces a choice, and the ending shows what that choice made of them.',
        good: 'Short films, sketches and any story with a character who changes.',
        less: 'Straight tutorials. Try Problem, attempt, setback, fix.',
        steps: [
            ['Show the ordinary world and who lives in it.', 'Who is this, and what do they want?', 'What is missing from their life that they have not noticed?'],
            ['Break the routine.', 'What happens that they cannot ignore?', 'What must they now do that they would rather not?'],
            ['Turn the story at its middle.', 'What do they learn that changes the goal?', 'How does it get harder from here, not easier?'],
            ['Bring them to the worst moment.', 'What do they lose, or nearly lose?', 'What choice does it force?'],
            ['Show what the choice made of them.', 'How does the last scene echo the first?', 'What is different about them now?'],
        ],
        tip: 'Write the last scene first. It tells you what the first scene has to set up.',
        pairs: ['there-and-back', 'reveal'],
    },
    'there-and-back': {
        promise: 'Leave what you know, struggle somewhere new, and come home changed.',
        idea: 'A journey works when the person who returns is not the one who left. Show the familiar place and the reason to leave it, put real obstacles in the way, let there be a point where giving up looks sensible, and then bring them back to where they started so we can see the difference.',
        good: 'Learning a new skill, a trip, a long project, a personal challenge.',
        less: 'Quick how-to videos with no change in the person making them.',
        steps: [
            ['Show where you start, and why you are leaving.', 'What are you comfortable with today?', 'What made staying put no longer enough?'],
            ['Meet the first thing that is harder than you thought.', 'What did you not know you did not know?', 'How did you get past it?'],
            ['Reach the point where you nearly stopped.', 'When did quitting look like the sensible choice?', 'What kept you going?'],
            ['Arrive, and say whether it is what you expected.', 'What does getting there look like?', 'What is different from the picture you had in your head?'],
            ['Come back to where you began.', 'What do you do differently now?', 'What would you tell the person in the first scene?'],
        ],
        tip: 'Film the same place or task at the start and the end. The contrast shows the change without a word.',
        pairs: ['three-acts', 'got-wrong'],
    },
    reveal: {
        promise: 'Hold one thing back, leave fair clues, and let the viewer enjoy the moment it lands.',
        idea: 'A reveal is a promise kept late. Tease it at the start without giving it away, leave two or three honest clues, let the viewer guess wrong once, and then show it plainly with no talking over the top. Afterwards, say what it means.',
        good: 'Unusual builds, surprises, mysteries and results worth waiting for.',
        less: 'Videos people search for by the result. They want it up front.',
        steps: [
            ['Tease the ending without showing it.', 'What can you show that raises the question?', 'What must stay hidden for the reveal to work?'],
            ['Leave clues along the way.', 'Which two or three details will make sense later?', 'Would a careful viewer be able to guess?'],
            ['Let them guess wrong.', 'What is the obvious guess?', 'How can you allow it without lying to them?'],
            ['Show it, and let it breathe.', 'What is the one shot?', 'Can you stay quiet for three seconds after it?'],
            ['Say what it means.', 'Now that they have seen it, what should they understand?', 'How do the clues look in hindsight?'],
        ],
        tip: 'Never cheat. Every clue must be true, or the reveal feels like a trick played on the viewer.',
        pairs: ['before-after', 'three-acts'],
    },
    'got-wrong': {
        promise: 'Own a mistake in the open and hand the viewer the lesson it cost you.',
        idea: 'People trust someone who can say they were wrong. Start with what you believed and make it sound reasonable, name the mistake without excuses, say what it cost and who paid, and then give the lesson and what to do instead. It is a story about changing your mind.',
        good: 'Lessons learned, corrections, and advice you no longer stand by.',
        less: 'Mistakes that only cost you a few minutes. Try Problem, attempt, setback, fix.',
        steps: [
            ['Say what you believed, and why it made sense.', 'What were you sure of?', 'Who else believes it today?'],
            ['Name the mistake plainly.', 'What did you actually do or say?', 'Can you tell it without the word "but"?'],
            ['Say what it cost.', 'Who paid for it, and how?', 'How did you find out?'],
            ['Draw out the lesson.', 'What do you understand now that you did not then?', 'What should have warned you?'],
            ['Give them what to do instead.', 'What is the first thing they should change?', 'How will they know it is working?'],
        ],
        tip: 'Spend longer on the cost than on the apology. The cost is what makes the lesson stick.',
        pairs: ['there-and-back', 'problem'],
    },
};

function storyShapeDetail(id) {
    return STORY_SHAPE_DETAIL[id] || null;
}

// The shapes the panel lists: the chosen one first, then the usual four
function panelShapes(chosenId) {
    const ids = [chosenId, ...STORY_PANEL_SHAPES.filter(id => id !== chosenId)].slice(0, STORY_PANEL_SHAPES.length);
    return ids.map(storyShape).filter(Boolean);
}

// The gallery's shapes for one kind of video, or all of them
function shapesOfKind(kind) {
    return STORY_KINDS.includes(kind) ? STORY_SHAPES.filter(shape => shape.kind === kind) : STORY_SHAPES.slice();
}

// The beat a line names, or null. A card's own spelling is used when it is one of ours.
function readBeatLine(line) {
    const match = BEAT_LINE.exec(line || '');
    if (!match) return null;
    const card = storyCard(match[1]);
    return card ? card.name : match[1];
}

// The script's sections: { title, line, end } where `line` is the heading's
// line and `end` the line after the section's last one
function scriptSections(text) {
    const lines = String(text || '').split('\n');
    const sections = [];
    lines.forEach((line, index) => {
        const match = SECTION_LINE.exec(line);
        if (!match) return;
        if (sections.length) sections[sections.length - 1].end = index;
        sections.push({ title: match[1], line: index, end: lines.length });
    });
    return sections;
}

// Every beat in the script: { name, line, section } where `section` is the
// index of the section it is in, or -1 above the first heading
function scriptBeats(text) {
    const beats = [];
    let section = -1;
    String(text || '').split('\n').forEach((line, index) => {
        if (SECTION_LINE.test(line)) {
            section++;
            return;
        }
        const name = readBeatLine(line);
        if (name) beats.push({ name, line: index, section });
    });
    return beats;
}

// The section the character at `offset` is in, or -1 above the first heading
function sectionAtOffset(text, offset) {
    const line = String(text || '').slice(0, Math.max(0, offset)).split('\n').length - 1;
    let found = -1;
    scriptSections(text).forEach((section, index) => {
        if (section.line <= line) found = index;
    });
    return found;
}

// Lines at the top of a script that describe the video. A beat never goes above them.
const SCRIPT_META_LINE = /^\s*\/\/\s*(title|description|style|duration|host|notes?)\s*:/i;

// Writes the beat's line under the section's heading, after any beats already
// there. A caret above the first heading (`section` -1) is in the notes people
// keep at the top, and a beat there would be lost among them, so it goes to the
// first section. A script with no sections takes it at the top, under any
// title and description lines. The same text comes back when the section
// already has the beat.
function addBeat(text, section, name) {
    const source = String(text || '');
    const lines = source.split('\n');
    const key = beatKey(name);
    const sections = scriptSections(source);
    const index = sections.length ? Math.min(Math.max(section, 0), sections.length - 1) : -1;
    if (scriptBeats(source).some(beat => beat.section === index && beatKey(beat.name) === key)) return source;
    let at = 0;
    if (index >= 0) {
        at = sections[index].line + 1;
    } else {
        while (at < lines.length && SCRIPT_META_LINE.test(lines[at])) at++;
    }
    while (at < lines.length && readBeatLine(lines[at])) at++;
    const card = storyCard(name);
    const line = `// Beat: ${card ? card.name : String(name).trim()}`;
    if (!source.trim()) return `${line}\n`;
    lines.splice(at, 0, line);
    return lines.join('\n');
}

// Writes the beat's line where the caret is: on a line of its own above the
// caret's line, so it lands where you are looking. It steps above a `@NAME`
// cue or a (direction) so it never parts them from their words, and on a
// heading's own line it goes under the heading. Above the first heading it
// goes into the first section, as addBeat does. The same text comes back when
// the section already has the beat.
function addBeatAt(text, offset, name) {
    const source = String(text || '');
    const section = sectionAtOffset(source, offset);
    const sections = scriptSections(source);
    if (section < 0 || !source.trim()) return addBeat(source, section, name);
    const key = beatKey(name);
    if (scriptBeats(source).some(beat => beat.section === section && beatKey(beat.name) === key)) return source;
    const lines = source.split('\n');
    let at = source.slice(0, Math.max(0, offset)).split('\n').length - 1;
    if (at <= sections[section].line) return addBeat(source, section, name);
    while (at - 1 > sections[section].line && /^\s*[@(]/.test(lines[at - 1])) at--;
    const card = storyCard(name);
    lines.splice(at, 0, `// Beat: ${card ? card.name : String(name).trim()}`);
    return lines.join('\n');
}

// A beat left above the first heading belongs to the first section: moves
// each one under that heading. The same text when there is none, or no section.
function settleLooseBeats(text) {
    const source = String(text || '');
    const loose = scriptBeats(source).filter(beat => beat.section === -1);
    if (!loose.length || !scriptSections(source).length) return source;
    const drop = new Set(loose.map(beat => beat.line));
    let settled = source.split('\n').filter((line, at) => !drop.has(at)).join('\n');
    loose.forEach((beat) => { settled = addBeat(settled, 0, beat.name); });
    return settled;
}

// Takes the beat's line out of the section (every section when `section` is null)
function removeBeat(text, section, name) {
    const source = String(text || '');
    const key = beatKey(name);
    const drop = new Set(scriptBeats(source)
        .filter(beat => beatKey(beat.name) === key && (section === null || section === undefined || beat.section === section))
        .map(beat => beat.line));
    if (!drop.size) return source;
    return source.split('\n').filter((line, index) => !drop.has(index)).join('\n');
}

// The shape's beats in order, each with whether the script has it
function shapeProgress(shape, beats) {
    const have = new Set(beats.map(beat => beatKey(beat.name)));
    return shape.beats.map(name => ({ name, has: have.has(beatKey(name)) }));
}

// The missing beat to offer while writing in `section` of `count` sections:
// the earliest one that belongs about where the section is in the script,
// else the nearest. `skip` holds the names put off for now. Null when nothing is missing.
function suggestBeat(shape, beats, section, count, skip = []) {
    const skipped = new Set([...skip].map(beatKey));
    const missing = shapeProgress(shape, beats)
        .map((beat, index) => ({ ...beat, index }))
        .filter(beat => !beat.has && !skipped.has(beatKey(beat.name)));
    if (!missing.length) return null;
    const here = count > 1 ? Math.max(0, section) / (count - 1) : 0;
    const step = shape.beats.length > 1 ? 1 / (shape.beats.length - 1) : 1;
    const place = beat => beat.index * (shape.beats.length > 1 ? step : 0);
    // A story is told in order: an earlier beat that is missing comes first
    // when it belongs within a beat's distance of here
    const near = missing.filter(beat => Math.abs(place(beat) - here) <= step + 1e-9);
    if (near.length) return near[0].name;
    missing.sort((a, b) => Math.abs(place(a) - here) - Math.abs(place(b) - here) || a.index - b.index);
    return missing[0].name;
}

// The section a missing beat most likely belongs in: the one nearest its place in the shape
function sectionForBeat(shape, name, count) {
    const index = shape.beats.findIndex(beat => beatKey(beat) === beatKey(name));
    if (index < 0 || count < 1) return -1;
    const place = shape.beats.length > 1 ? index / (shape.beats.length - 1) : 0;
    return Math.round(place * (count - 1));
}

// Adds a section for each beat of the shape the script does not have yet,
// each with its beat line and its card's question as a note to write against.
// A new section goes in front of the section that holds the next beat the
// script does have, so the story stays in order; after the last one, at the
// end. { text, added } where `added` is the number of sections.
function layOutShape(text, shape) {
    const source = String(text || '');
    const beats = scriptBeats(source);
    const progress = shapeProgress(shape, beats);
    if (progress.every(beat => beat.has)) return { text: source, added: 0 };
    const sections = scriptSections(source);
    const lines = source.trim() ? source.replace(/\s+$/, '').split('\n') : [];
    const block = (name) => {
        const card = storyCard(name);
        return [`### ${name}`, `// Beat: ${name}`, ...(card ? [`// ${card.question}`] : []), ''];
    };
    // The heading line each missing beat goes in front of, or the end
    const inserts = new Map();
    let added = 0;
    progress.forEach((beat, index) => {
        if (beat.has) return;
        let at = lines.length;
        for (const later of progress.slice(index + 1)) {
            if (!later.has) continue;
            const found = beats.find(item => beatKey(item.name) === beatKey(later.name));
            if (found && sections[found.section]) at = sections[found.section].line;
            else if (found) at = 0;
            break;
        }
        inserts.set(at, [...(inserts.get(at) || []), ...block(beat.name)]);
        added++;
    });
    [...inserts.keys()].sort((x, y) => y - x).forEach((at) => {
        const extra = inserts.get(at);
        // At the end the new sections need a blank line before them, not after
        if (at === lines.length) lines.push(...(lines.length ? [''] : []), ...extra.slice(0, -1));
        else lines.splice(at, 0, ...extra);
    });
    return { text: `${lines.join('\n')}\n`, added };
}

// ---- The outline's Story tab: the script through the chosen shape ----

// The beat each shot belongs to. A beat runs from its line to the next beat's
// line. It starts with the shot it is written inside (words follow it before
// the next shot), or else with the next shot: a beat under a section's
// heading, or between two shots, is about what comes after it.
// `shots` are in script order, each with the `line` its shot starts on.
// Returns one entry per shot: an index into `beats`, or -1 before the first.
function beatOfShots(text, beats, shots) {
    const lines = String(text || '').split('\n');
    const starts = beats.map((beat) => {
        const next = shots.findIndex(shot => shot.line > beat.line);
        const inside = (next < 0 ? shots.length : next) - 1;
        const until = next < 0 ? lines.length : shots[next].line;
        let own = inside >= 0;
        // A heading between the shot and the beat ends that shot
        for (let i = own ? shots[inside].line + 1 : 0; own && i < beat.line; i++) if (SECTION_LINE.test(lines[i])) own = false;
        let words = false;
        for (let i = beat.line + 1; i < until && !words; i++) {
            const line = lines[i].trim();
            if (SECTION_LINE.test(line)) break;
            words = !!line && !line.startsWith('//') && !line.startsWith('#');
        }
        if (own && (words || next < 0)) return inside;
        return next < 0 ? shots.length : next;
    });
    return shots.map((shot, index) => {
        let owner = -1;
        starts.forEach((start, beat) => { if (start <= index) owner = beat; });
        return owner;
    });
}

// What the Story tab draws. `shots`: { id, line, seconds, section, sectionId, title, sectionShots }.
// rows: the shape's beats in the shape's order, then any other beats the
// script names; each { name, number, has, start, seconds, shots }.
// parts: the same time as runs in script order, for the bar. lead: shots
// before the first beat.
function storyStructure(text, shape, shots) {
    const beats = scriptBeats(text);
    const owners = beatOfShots(text, beats, shots);
    const rows = shape.beats.map((name, index) => ({ name, number: index + 1, has: false, start: null, seconds: 0, shots: [] }));
    const lead = { name: null, number: 0, has: true, start: 0, seconds: 0, shots: [] };
    const rowFor = (name) => {
        let row = rows.find(item => beatKey(item.name) === beatKey(name));
        if (!row) {
            row = { name, number: 0, has: false, start: null, seconds: 0, shots: [] };
            rows.push(row);
        }
        return row;
    };
    beats.forEach((beat) => { rowFor(beat.name).has = true; });
    const parts = [];
    let clock = 0;
    shots.forEach((shot, index) => {
        const row = owners[index] < 0 ? lead : rowFor(beats[owners[index]].name);
        if (row.start === null) row.start = clock;
        row.seconds += shot.seconds;
        row.shots.push(shot);
        const last = parts[parts.length - 1];
        if (last && last.row === row) last.seconds += shot.seconds;
        else parts.push({ row, seconds: shot.seconds });
        clock += shot.seconds;
    });
    return { rows, lead, parts, total: clock, beats: beats.length };
}

// ---- Editing in the Story tab ----
// A row moved or added there changes the script's order with the same code as
// the Sections tab (script_cards.js). What is added here is the beats: every
// shot keeps the beat it had, and the moved or new one takes the beat of the
// list it was put in, wherever the beat lines happened to sit.

// Each shot of the script in order: its group (section), its place in it and its line
function scriptShotPlaces(text) {
    const script = splitScriptGroups(text);
    const count = part => (part.match(/\n/g) || []).length;
    const places = [];
    let line = count(script.preamble);
    script.groups.forEach((group, g) => {
        if (group.scene) line += count(group.scene.text);
        group.shots.forEach((block, s) => {
            places.push({ group: g, shot: s, line, headed: !!group.scene });
            line += count(block.text);
        });
    });
    return places;
}

// The beat each shot is in, by name, or null before the first beat
function beatNamesOfShots(text) {
    const beats = scriptBeats(text);
    return beatOfShots(text, beats, scriptShotPlaces(text)).map(owner => (owner < 0 ? null : beats[owner].name));
}

function sameBeatNames(a, b) {
    return a.length === b.length && a.every((name, index) => beatKey(name) === beatKey(b[index]));
}

// The script with its beat lines written so that shot i is in beat names[i].
// Left alone when it already is. Otherwise the lines are written afresh: one
// where each run of a beat starts, under the section's heading for its first
// shot and above the shot otherwise, in the words the script used for that
// beat. A beat line that held no shots (a section laid out and not yet
// filmed) is kept where it is, unless it would take a shot from another.
function setShotBeats(text, names) {
    if (sameBeatNames(beatNamesOfShots(text), names)) return text;
    const lines = text.split('\n');
    const beats = scriptBeats(text);
    const places = scriptShotPlaces(text);
    const owners = beatOfShots(text, beats, places);
    const spelled = new Map();
    beats.forEach((beat) => { if (!spelled.has(beatKey(beat.name))) spelled.set(beatKey(beat.name), lines[beat.line].trim()); });
    const written = (keepEmpty) => {
        const drop = new Set(beats.filter((beat, index) => !(keepEmpty && !owners.includes(index))).map(beat => beat.line));
        const add = new Map();
        names.forEach((name, index) => {
            if (!name || beatKey(name) === beatKey(names[index - 1])) return;
            let at = places[index].line;
            if (places[index].shot === 0 && places[index].headed) {
                // Under the heading of the section this shot opens
                let heading = at - 1;
                while (heading >= 0 && !SECTION_LINE.test(lines[heading])) heading--;
                if (heading >= 0) at = heading + 1;
            }
            add.set(at, (add.get(at) || []).concat(spelled.get(beatKey(name)) || `// Beat: ${name}`));
        });
        const out = [];
        lines.forEach((line, index) => {
            if (add.has(index)) out.push(...add.get(index));
            if (!drop.has(index)) out.push(line);
        });
        return out.join('\n');
    };
    const kept = written(true);
    return sameBeatNames(beatNamesOfShots(kept), names) ? kept : written(false);
}

// Numbers the shots' blocks, so they can be followed through a move
function numberedScript(text) {
    const script = splitScriptGroups(text);
    let ordinal = 0;
    script.groups.forEach((group) => { group.shots.forEach((block) => { block.ordinal = ordinal++; }); });
    return script;
}

function scriptOrdinals(script) {
    return script.groups.flatMap(group => group.shots.map(block => block.ordinal));
}

// Moves a row of the Story tab. `row`: { group, shot, section } where a
// section row is the whole section with its heading. `place`: the shot it
// was dropped `after` or `before` ({ group, shot }, either may be null) and
// the `beat` of the list it was dropped in (null: before the first beat).
// With neither `after` nor `before` (a beat with no rows) nothing moves in
// the script and the row only takes the beat.
function moveStoryRow(text, row, place) {
    const names = beatNamesOfShots(text);
    const script = numberedScript(text);
    const group = script.groups[row.group];
    if (!group || !group.shots[row.shot]) return null;
    const whole = !!row.section && !!group.scene;
    const moved = new Set(whole ? group.shots.map(block => block.ordinal) : [group.shots[row.shot].ordinal]);
    if (whole) {
        const rest = script.groups.map((_, index) => index).filter(index => index !== row.group);
        let to = null;
        if (place.after && place.after.group !== row.group) to = rest.indexOf(place.after.group) + 1;
        else if (place.before && place.before.group !== row.group) to = rest.indexOf(place.before.group);
        if (to !== null && to !== row.group) moveScriptScene(script, row.group, to);
    } else {
        const near = place.after || place.before;
        if (near) {
            const sooner = near.group === row.group && row.shot < near.shot ? 1 : 0;
            const to = { group: near.group, shot: near.shot + (place.after ? 1 : 0) - sooner };
            if (to.group !== row.group || to.shot !== row.shot) moveScriptShot(script, row.group, row.shot, to.group, to.shot);
        }
    }
    const wanted = scriptOrdinals(script).map(ordinal => (moved.has(ordinal) ? (place.beat || null) : names[ordinal]));
    return setShotBeats(joinScriptGroups(script), wanted);
}

// Adds a shot called `name` as shot `shot` of `group`, in `beat`
function addStoryShot(text, group, shot, name, beat, camera = 'SHOT') {
    const names = beatNamesOfShots(text);
    const script = numberedScript(text);
    if (!script.groups[group]) return null;
    const block = renameShotBlock(newShotBlock(camera), name);
    block.ordinal = -1;
    script.groups[group].shots.splice(shot, 0, block);
    const wanted = scriptOrdinals(script).map(ordinal => (ordinal === -1 ? (beat || null) : names[ordinal]));
    return setShotBeats(joinScriptGroups(script), wanted);
}

function storySeconds(seconds) {
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    const part = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    if (!minutes) return part(rest, 'second');
    return rest ? `${part(minutes, 'minute')} ${part(rest, 'second')}` : part(minutes, 'minute');
}

// One or two plain sentences on where the time goes, or '' when there is too little to say
function pacingNote(structure, shape) {
    const present = structure.rows.filter(row => row.seconds > 0);
    if (present.length < 2 || !structure.total) return '';
    const longest = present.reduce((a, b) => (b.seconds > a.seconds ? b : a));
    const share = longest.seconds / structure.total;
    const sentences = [];
    if (share >= 0.5) {
        const much = share >= 0.9 ? 'almost all' : share >= 0.7 ? 'about three quarters' : share >= 0.6 ? 'nearly two thirds' : 'over half';
        const at = shape.beats.findIndex(name => beatKey(name) === beatKey(longest.name));
        const next = at >= 0 ? structure.rows[at + 1] : null;
        const waiting = next && next.number && !next.has ? `, and there is no ${next.name.toLowerCase()} after it yet` : '';
        sentences.push(`${longest.name} runs for ${storySeconds(longest.seconds)}, ${much} of the video${waiting}.`);
    } else {
        sentences.push('No beat takes more than half of the video.');
    }
    const last = structure.rows[shape.beats.length - 1];
    if (last && last !== longest) {
        sentences.push(last.seconds > 0 ? `${last.name} gets ${storySeconds(last.seconds)}.` : `There is no ${last.name.toLowerCase()} yet.`);
    }
    return sentences.join(' ');
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        STORY_CARDS, STORY_SHAPES, STORY_GROUPS, STORY_KINDS, STORY_PANEL_SHAPES, STORY_SHAPE_DETAIL, storyShapeDetail, storyDetailHTML: (...args) => storyDetailHTML(...args), setGalleryOpen: (id) => { storyGalleryState.open = id; }, beatOfShots, scriptShotPlaces, beatNamesOfShots, setShotBeats, moveStoryRow, addStoryShot, storyStructure, pacingNote, storySeconds, outlineStoryHTML: (...args) => outlineStoryHTML(...args), storyArt: id => STORY_ART[id], storyShapesHTML, storyGalleryHTML, setGalleryKind: (kind) => { storyGalleryState.kind = kind; }, panelShapes, shapesOfKind, storyCard, storyShape, defaultStoryShape, readBeatLine, scriptSections,
        scriptBeats, sectionAtOffset, addBeat, addBeatAt, settleLooseBeats, removeBeat, shapeProgress, suggestBeat, sectionForBeat, layOutShape,
    };
}

// ---- The panel ----

// `caret` is where the caret last was in the script, or null before it has been there
const storyState = { tab: 'cards', open: null, skipped: new Set(), section: -1, caret: null };

function storyEscape(text) {
    return String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function storyShapeKey() {
    return `filmcolab.storyShape.${typeof storyboardId !== 'undefined' ? storyboardId : ''}`;
}

// A beat's number in the chosen shape, 1 for its first beat; 0 when the
// shape doesn't have it. The script editor draws beat lines with it.
function storyBeatNumber(name) {
    const index = chosenStoryShape().beats.findIndex(beat => beatKey(beat) === beatKey(name));
    return index + 1;
}

function chosenStoryShape() {
    let id = null;
    try {
        id = localStorage.getItem(storyShapeKey());
    } catch (error) {
        // Private browsing: the default shape is used
    }
    const style = typeof writingStyle === 'function' ? writingStyle() : 'youtube';
    return storyShape(id) || storyShape(defaultStoryShape(style));
}

function chooseStoryShape(id) {
    try {
        localStorage.setItem(storyShapeKey(), id);
    } catch (error) {
        // Not remembered, and that is all
    }
    storyState.skipped.clear();
    renderStoryPanel();
    renderStoryGallery();
    // The beat lines in the script show their numbers in this shape
    if (typeof redrawScriptHighlight === 'function') redrawScriptHighlight();
    renderOutlineStory();
}

function storyCanWrite() {
    return !(typeof isViewOnlyProject === 'function' && typeof storyboard !== 'undefined' && isViewOnlyProject(storyboard));
}

function storyScriptText() {
    return document.getElementById('markdown-editor')?.value || '';
}

function storyExample(card) {
    const film = typeof writingStyle === 'function' && writingStyle() === 'film';
    return film ? card.film : card.example;
}

// What the panel knows about the script right now
function storyNow() {
    const text = storyScriptText();
    const sections = scriptSections(text);
    const beats = scriptBeats(text);
    const shape = chosenStoryShape();
    // Above the first heading counts as the first section: that is where a beat added there goes
    const section = sections.length ? Math.min(Math.max(storyState.section, 0), sections.length - 1) : -1;
    const suggestion = suggestBeat(shape, beats, section, sections.length, storyState.skipped);
    return { text, sections, beats, shape, section, suggestion };
}

function storySectionName(now, index) {
    const section = now.sections[index];
    return section ? (section.title || 'Untitled') : 'the top of the script';
}

function storyCardBody(card, now, extra = '') {
    const here = now.beats.filter(beat => beatKey(beat.name) === beatKey(card.name));
    const inThisSection = here.some(beat => beat.section === now.section);
    const where = here.length
        ? `<p class="story-card-where">In ${here.map(beat => `“${storyEscape(storySectionName(now, beat.section))}”`).join(', ')}</p>` : '';
    const write = storyCanWrite();
    const add = write && !inThisSection
        ? `<button type="button" class="btn btn-primary" data-story="add" data-beat="${storyEscape(card.name)}">Add this beat</button>` : '';
    const remove = write && here.length
        ? `<button type="button" class="btn btn-light" data-story="remove" data-beat="${storyEscape(card.name)}">Remove</button>` : '';
    return `<p class="story-card-question">${storyEscape(card.question)}</p>`
        + `<div class="story-card-example"><span class="story-card-example-label">For example</span>${storyEscape(storyExample(card))}</div>`
        + where
        + `<div class="story-card-actions">${add}${remove}${extra}</div>`;
}

function storyCardHTML(card, now, { suggested = false } = {}) {
    const open = suggested || storyState.open === card.name;
    const has = now.beats.some(beat => beatKey(beat.name) === beatKey(card.name));
    const head = `<span class="story-dot story-dot-${card.group}" aria-hidden="true"></span><span class="story-card-name">${storyEscape(card.name)}</span>`
        + (has ? '<i class="bi bi-check2 story-card-has" aria-hidden="true"></i><span class="visually-hidden"> (in the script)</span>' : '')
        + `<span class="story-card-group">${STORY_GROUPS[card.group]}</span>`;
    if (suggested) {
        const later = `<button type="button" class="btn btn-light" data-story="skip" data-beat="${storyEscape(card.name)}">Not now</button>`;
        return `<section class="story-card story-card-open story-card-suggested story-group-${card.group}"><h4 class="story-card-head">${head}</h4>`
            + storyCardBody(card, now, later)
            + '</section>';
    }
    return `<section class="story-card${open ? ' story-card-open' : ''} story-group-${card.group}">`
        + `<h4 class="story-card-head"><button type="button" class="story-card-toggle" data-story="open" data-beat="${storyEscape(card.name)}" aria-expanded="${open}">${head}</button></h4>`
        + (open ? storyCardBody(card, now) : '')
        + '</section>';
}

// A beat above the first heading sits among the notes at the top of the
// script, where it is easy to lose: offer to put it in the first section
function storyLooseHTML(now) {
    const loose = now.beats.filter(beat => beat.section === -1);
    if (!loose.length || !now.sections.length || !storyCanWrite()) return '';
    const names = loose.map(beat => beat.name).join(', ');
    const first = now.sections[0].title || 'Untitled';
    return `<p class="story-strip-note">${storyEscape(names)} ${loose.length === 1 ? 'is' : 'are'} above the first section, among the notes.</p>`
        + `<div class="story-card-actions"><button type="button" class="btn btn-light" data-story="settle">Move to “${storyEscape(first)}”</button></div>`;
}

function storyStripHTML(now) {
    const chips = shapeProgress(now.shape, now.beats).map((beat) => {
        if (!beat.has) return `<li class="story-beat story-beat-missing">${storyEscape(beat.name)}<span class="visually-hidden"> (missing)</span></li>`;
        return `<li class="story-beat story-beat-has"><button type="button" data-story="show" data-beat="${storyEscape(beat.name)}">${storyEscape(beat.name)}</button></li>`;
    }).join('');
    const firstMissing = shapeProgress(now.shape, now.beats).find(beat => !beat.has);
    const noteFor = now.suggestion || (firstMissing && firstMissing.name);
    const note = noteFor ? (storyCard(noteFor)?.missing || '') : 'Every beat of this shape is in the script.';
    return `<div class="story-strip"><p class="story-strip-shape">Shape: ${storyEscape(now.shape.name)}</p>`
        + `<ul class="story-beats" aria-label="Beats of this shape">${chips}</ul>`
        + (note ? `<p class="story-strip-note">${storyEscape(note)}</p>` : '') + storyLooseHTML(now) + '</div>';
}

function storyCardsHTML(now) {
    const suggested = now.suggestion ? storyCard(now.suggestion) : null;
    const where = now.sections.length ? `Suggested for “${storyEscape(storySectionName(now, Math.max(0, now.section)))}”` : 'Suggested to start with';
    const rest = STORY_CARDS.filter(card => !suggested || card.name !== suggested.name);
    const inShape = new Set(now.shape.beats.map(beatKey));
    // The chosen shape's cards first, then the rest of the deck
    rest.sort((a, b) => Number(inShape.has(beatKey(b.name))) - Number(inShape.has(beatKey(a.name))));
    return storyStripHTML(now) + '<div class="story-list">'
        + (suggested ? `<h4 class="story-label">${where}</h4>${storyCardHTML(suggested, now, { suggested: true })}` : '')
        + `<h4 class="story-label">${suggested ? 'More cards' : 'Cards'}</h4>`
        + rest.map(card => storyCardHTML(card, now)).join('')
        + '</div>';
}

// A shape's beats in order, as one numbered line
function storyStepsHTML(shape) {
    return `<span class="story-steps">${shape.beats.map(name => `<span class="story-step">${storyEscape(name)}</span>`).join('')}</span>`;
}

// The whole card is the button that chooses the shape
function storyShapesHTML(now) {
    const write = storyCanWrite();
    return '<div class="story-list">'
        + `<button type="button" class="story-browse" data-story="gallery"><i class="bi bi-arrows-fullscreen" aria-hidden="true"></i> Browse all ${STORY_SHAPES.length} shapes<span class="story-browse-hint">Opens full screen</span></button>`
        + '<p class="story-hint">Click a shape to use it.</p>'
        + panelShapes(now.shape.id).map((shape) => {
            const chosen = shape.id === now.shape.id;
            const missing = shapeProgress(shape, now.beats).filter(beat => !beat.has).length;
            const action = chosen && write && missing
                ? '<div class="story-card-actions"><button type="button" class="btn btn-primary" data-story="layout">Lay out these sections</button></div>' : '';
            return `<section class="story-shape${chosen ? ' story-shape-chosen' : ''}">`
                + `<button type="button" class="story-shape-pick" data-story="shape" data-shape="${shape.id}" aria-pressed="${chosen}">`
                + '<span class="story-radio" aria-hidden="true"></span>'
                + `<span class="story-shape-name">${storyEscape(shape.name)}</span>`
                + `<span class="story-shape-about">${storyEscape(shape.about)}</span>`
                + storyStepsHTML(shape) + '</button>' + action + '</section>';
        }).join('') + '</div>';
}

// ---- The gallery: every shape, full screen ----

// The gallery's banners. A colour is a class (sa-f-… fills, sa-s-… strokes)
// that story_beats.css mixes from the tokens, as a shot thumbnail's art is.
// A small round robot with a face. mood: happy | sad | wow
const storyBot = (x, y, c, mood = 'happy', s = 1) => {
  const mouth = mood === 'sad' ? `<path class="sa-s-ink" d="M-5 9 q5 -5 10 0" fill="none" stroke-width="1.8" stroke-linecap="round"/>`
    : mood === 'wow' ? `<circle class="sa-f-ink" cx="0" cy="8" r="2.6"/>`
    : `<path class="sa-s-ink" d="M-5 6 q5 6 10 0" fill="none" stroke-width="1.8" stroke-linecap="round"/>`;
  return `<g transform="translate(${x} ${y}) scale(${s})"><line class="sa-s-ink" x1="0" y1="-16" x2="0" y2="-23" stroke-width="1.8"/><circle class="sa-f-paper sa-s-ink" cx="0" cy="-25" r="3" stroke-width="1.5"/>
  <rect class="sa-f-${c} sa-s-ink" x="-17" y="-16" width="34" height="30" rx="11" stroke-width="1.8"/>
  <circle class="sa-f-ink" cx="-6" cy="-3" r="2.4"/><circle class="sa-f-ink" cx="6" cy="-3" r="2.4"/><circle class="sa-f-paper" cx="-11" cy="3" r="2.2" opacity=".55"/><circle class="sa-f-paper" cx="11" cy="3" r="2.2" opacity=".55"/>${mouth}
  <rect class="sa-f-${c} sa-s-ink" x="-9" y="14" width="6" height="7" rx="2" stroke-width="1.5"/><rect class="sa-f-${c} sa-s-ink" x="3" y="14" width="6" height="7" rx="2" stroke-width="1.5"/></g>`;
};
const storySpark = (x, y, c = 'yellow') => `<path class="sa-f-${c} sa-s-ink" transform="translate(${x} ${y})" d="M0 -7 L2 -2 L7 0 L2 2 L0 7 L-2 2 L-7 0 L-2 -2 Z" stroke-width="1"/>`;
// One banner per shape: its ground colour, then the drawing (320 by 96)
const STORY_ART = {
  problem: ['1l', `<g transform="translate(70 50)"><circle class="sa-f-paper sa-s-ink" r="20" stroke-width="1.8" stroke-dasharray="7 5"/><circle class="sa-f-1l sa-s-ink" r="6" stroke-width="1.8"/><path class="sa-s-6d" d="M-4 -30 l6 9 -7 3 6 9" fill="none" stroke-width="2.4" stroke-linecap="round"/></g>
    <path class="sa-s-ink" d="M104 50 h34" stroke-width="1.8" stroke-dasharray="3 5" stroke-linecap="round"/>${storyBot(168, 50, '1')}
    <g transform="translate(190 38) rotate(35)"><rect class="sa-f-grey sa-s-ink" x="-3" y="-2" width="6" height="26" rx="3" stroke-width="1.5"/><path class="sa-f-grey sa-s-ink" d="M-7 -12 a8 8 0 1 0 14 0 l-4 5 h-6 z" stroke-width="1.5"/></g>
    <path class="sa-s-ink" d="M212 50 h30" stroke-width="1.8" stroke-dasharray="3 5" stroke-linecap="round"/><g transform="translate(268 50)"><circle class="sa-f-2 sa-s-ink" r="18" stroke-width="1.8"/><path class="sa-s-ink" d="M-8 0 l6 6 11 -12" fill="none" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></g>${storySpark(292, 26)}`],
  'before-after': ['3l', `<path class="sa-f-greyl" d="M0 0 H175 L145 96 H0 Z"/><path class="sa-s-greyd" d="M30 70 q10 -20 22 -4 t20 -6 t18 8" fill="none" stroke-width="2" stroke-linecap="round"/><path class="sa-s-greyd" d="M40 28 l14 10 M100 22 l-12 14 M60 16 l4 12" stroke-width="2" stroke-linecap="round"/>${storyBot(88, 52, 'grey', 'sad')}
    <line class="sa-s-ink" x1="175" y1="0" x2="145" y2="96" stroke-width="1.8"/>${storyBot(232, 52, '3m')}${storySpark(272, 30)}${storySpark(196, 28, 'paper')}${storySpark(284, 66, 'paper')}<path class="sa-s-ink" d="M196 78 h72" stroke-width="1.8" stroke-linecap="round"/>`],
  'three-acts': ['al', `<rect class="sa-f-a sa-s-ink" x="40" y="70" width="240" height="14" rx="3" stroke-width="1.8"/><path class="sa-f-6d sa-s-ink" d="M40 6 h240 v12 q-20 10 -40 0 q-20 10 -40 0 q-20 10 -40 0 q-20 10 -40 0 q-20 10 -40 0 q-20 10 -40 0 z" stroke-width="1.8"/>
    <path class="sa-f-6 sa-s-ink" d="M40 18 q16 26 0 52 z M280 18 q-16 26 0 52 z" stroke-width="1.8"/>
    ${['I', 'II', 'III'].map((n, i) => `<g transform="translate(${104 + i * 34} ${58 - i * 8})"><rect class="sa-f-paper sa-s-ink" x="-13" y="-10" width="26" height="${20 + i * 8}" rx="3" stroke-width="1.6"/><text class="sa-f-ink" y="5" text-anchor="middle" font-size="12" font-weight="700">${n}</text></g>`).join('')}${storyBot(228, 48, 'am', 'wow')}`],
  question: ['5l', `${storyBot(96, 54, '5m')}<g transform="translate(150 34)"><path class="sa-f-paper sa-s-ink" d="M-22 -22 h44 a8 8 0 0 1 8 8 v24 a8 8 0 0 1 -8 8 h-30 l-12 10 v-10 h-2 a8 8 0 0 1 -8 -8 v-24 a8 8 0 0 1 8 -8 z" stroke-width="1.8"/><text class="sa-f-5d" y="9" text-anchor="middle" font-size="28" font-weight="800">?</text></g>
    <path class="sa-s-ink" d="M190 48 h26" stroke-width="1.8" stroke-dasharray="3 5" stroke-linecap="round"/><g transform="translate(244 44)"><path class="sa-f-yellow sa-s-ink" d="M0 -20 a15 15 0 0 1 9 27 v6 h-18 v-6 a15 15 0 0 1 9 -27 z" stroke-width="1.8"/><rect class="sa-f-grey sa-s-ink" x="-7" y="15" width="14" height="6" rx="2" stroke-width="1.5"/><path class="sa-s-ink" d="M-22 -18 l-6 -5 M22 -18 l6 -5 M0 -27 v-8" stroke-width="1.8" stroke-linecap="round"/></g>`],
  reveal: ['4l', `<rect class="sa-f-paper sa-s-ink" x="120" y="50" width="80" height="34" rx="4" stroke-width="1.8"/><path class="sa-f-4 sa-s-ink" d="M112 54 q48 -62 96 0 q-10 8 -20 -2 q-14 12 -28 0 q-14 12 -28 0 q-10 10 -20 2 z" stroke-width="1.8"/><circle class="sa-f-paper sa-s-ink" cx="160" cy="12" r="5" stroke-width="1.6"/>
    ${storySpark(96, 30)}${storySpark(226, 26)}${storySpark(238, 62, 'paper')}${storySpark(84, 66, 'paper')}${storyBot(160, 72, '4m', 'wow', 0.62)}${storyBot(52, 56, '4m')}${storyBot(270, 56, '4m', 'wow')}`],
  clock: ['yl', `<g transform="translate(92 52)"><rect class="sa-f-grey sa-s-ink" x="-5" y="-36" width="10" height="8" rx="2" stroke-width="1.6"/><circle class="sa-f-paper sa-s-ink" r="26" stroke-width="2"/><circle class="sa-f-ink" cx="-9" cy="-5" r="2.6"/><circle class="sa-f-ink" cx="9" cy="-5" r="2.6"/><circle class="sa-f-ink" cx="0" cy="9" r="3.2"/><path class="sa-s-ink" d="M0 -26 v5 M26 0 h-5 M0 26 v-5 M-26 0 h5" stroke-width="1.8"/><path class="sa-s-6d" d="M0 0 L12 -14" stroke-width="2.6" stroke-linecap="round"/></g>
    <path class="sa-s-ink" d="M150 38 h22 M144 52 h30 M152 66 h20" stroke-width="2" stroke-linecap="round"/><g transform="rotate(-10 214 52)">${storyBot(214, 52, 'yellow')}</g><path class="sa-s-ink" d="M256 20 v56" stroke-width="2"/><path class="sa-f-paper sa-s-ink" d="M256 20 h30 l-8 9 8 9 h-30 z" stroke-width="1.8"/><path class="sa-f-ink" d="M262 24 h6 v5 h-6 z M274 29 h6 v5 h-6 z"/>`],
  'third-time': ['8l', `<path class="sa-f-paper sa-s-ink" d="M40 84 h70 v-18 h70 v-18 h70 v-18 h40 v54 z" stroke-width="1.8"/><text class="sa-f-6d" x="75" y="60" text-anchor="middle" font-size="20" font-weight="800">×</text><text class="sa-f-6d" x="145" y="42" text-anchor="middle" font-size="20" font-weight="800">×</text>
    ${storyBot(214, 24, '8m', 'happy', 0.8)}<path class="sa-s-ink" d="M266 30 v-24" stroke-width="2"/><path class="sa-f-2 sa-s-ink" d="M266 6 h20 l-6 6 6 6 h-20 z" stroke-width="1.6"/>${storySpark(244, 10)}`],
  myth: ['7l', `<g transform="translate(96 44)"><path class="sa-f-paper sa-s-ink" d="M-30 -22 h60 a8 8 0 0 1 8 8 v24 a8 8 0 0 1 -8 8 h-40 l-12 10 v-10 h-8 a8 8 0 0 1 -8 -8 v-24 a8 8 0 0 1 8 -8 z" stroke-width="1.8"/><path class="sa-s-greyd" d="M-22 -8 h44 M-22 2 h30" stroke-width="2.4" stroke-linecap="round"/></g>
    <g transform="translate(142 50)"><circle class="sa-f-7l sa-s-ink" r="20" fill-opacity=".8" stroke-width="2.4"/><path class="sa-s-ink" d="M14 15 l18 18" stroke-width="6" stroke-linecap="round"/><path class="sa-s-paper" d="M-8 -6 a10 10 0 0 1 8 -6" fill="none" stroke-width="2.4" stroke-linecap="round"/></g>
    ${storyBot(214, 54, '7m', 'wow')}<g transform="translate(266 34)"><circle class="sa-f-2 sa-s-ink" r="12" stroke-width="1.6"/><path class="sa-s-ink" d="M-5 0 l4 4 7 -8" fill="none" stroke-width="2.2" stroke-linecap="round"/></g><g transform="translate(282 66)"><circle class="sa-f-6m sa-s-ink" r="12" stroke-width="1.6"/><path class="sa-s-ink" d="M-4 -4 l8 8 M4 -4 l-8 8" stroke-width="2.2" stroke-linecap="round"/></g>`],
  'there-and-back': ['2l', `<path class="sa-f-2m sa-s-ink" d="M0 96 V70 q40 -34 80 -6 q40 -40 90 -8 q50 -36 150 -2 V96 z" stroke-width="1.8"/><path class="sa-s-paper" d="M30 86 q40 -30 80 -8 t80 -10 t80 -22" fill="none" stroke-width="4" stroke-dasharray="2 9" stroke-linecap="round"/>
    <circle class="sa-f-yellow sa-s-ink" cx="52" cy="22" r="12" stroke-width="1.8"/>${storyBot(92, 52, '2', 'happy', 0.8)}<rect class="sa-f-6 sa-s-ink" x="71" y="46" width="9" height="14" rx="3" stroke-width="1.4"/>
    <path class="sa-s-ink" d="M276 50 v-34" stroke-width="2"/><path class="sa-f-6m sa-s-ink" d="M276 16 h24 l-7 7 7 7 h-24 z" stroke-width="1.6"/><path class="sa-s-ink" d="M190 26 l8 -6 8 6 M214 20 l6 -5 6 5" fill="none" stroke-width="1.6" stroke-linecap="round"/>`],
  'head-to-head': ['3l', `<path class="sa-f-1l" d="M0 0 H170 L150 96 H0 Z"/>${storyBot(92, 52, '1')}${storyBot(232, 52, '3m')}<g transform="translate(160 48)"><path class="sa-f-yellow sa-s-ink" d="M0 -24 L7 -8 L24 -8 L10 3 L16 20 L0 10 L-16 20 L-10 3 L-24 -8 L-7 -8 Z" stroke-width="1.8"/><text class="sa-f-ink" y="5" text-anchor="middle" font-size="11" font-weight="800">VS</text></g>
    <path class="sa-s-ink" d="M118 40 l10 -4 M118 52 l12 0 M206 40 l-10 -4 M206 52 l-12 0" stroke-width="2" stroke-linecap="round"/>`],
  'how-it-works': ['al', `${storyBot(160, 54, 'am', 'happy', 1.05)}<g class="sa-s-ink" stroke-width="1.6" stroke-dasharray="3 4" fill="none"><path d="M138 40 L84 28"/><path d="M182 40 L238 28"/><path d="M140 66 L86 74"/><path d="M180 66 L238 74"/></g>
    <g transform="translate(70 26)"><circle class="sa-f-paper sa-s-ink" r="13" stroke-width="1.8" stroke-dasharray="6 4"/><circle class="sa-f-al sa-s-ink" r="4" stroke-width="1.5"/></g><g transform="translate(252 26)"><rect class="sa-f-2 sa-s-ink" x="-13" y="-9" width="26" height="18" rx="3" stroke-width="1.8"/><path class="sa-s-ink" d="M-7 -9 v-5 M0 -9 v-5 M7 -9 v-5 M-7 9 v5 M0 9 v5 M7 9 v5" stroke-width="1.5"/></g>
    <g transform="translate(70 76)"><rect class="sa-f-yellow sa-s-ink" x="-14" y="-7" width="22" height="14" rx="3" stroke-width="1.8"/><rect class="sa-f-grey sa-s-ink" x="8" y="-3" width="5" height="6" stroke-width="1.4"/></g><g transform="translate(252 76)"><path class="sa-s-6d" d="M-12 6 q4 -18 12 0 t12 0" fill="none" stroke-width="2.4" stroke-linecap="round"/></g>`],
  'got-wrong': ['6l', `<g transform="translate(84 58) rotate(-8)"><path class="sa-f-paper sa-s-ink" d="M-18 -14 l8 -6 10 4 9 -5 9 8 -3 10 5 9 -9 8 -10 -3 -9 5 -8 -8 3 -9 -7 -8 z" stroke-width="1.8"/><path class="sa-s-greyd" d="M-6 -4 l10 4 M-8 6 l12 -2" stroke-width="1.6" stroke-linecap="round"/></g>
    ${storyBot(160, 54, '6m', 'sad')}<g transform="translate(170 40) rotate(-20)"><rect class="sa-f-3l sa-s-ink" x="-10" y="-4" width="20" height="8" rx="4" stroke-width="1.4"/><path class="sa-s-ink" d="M-3 -4 v8 M3 -4 v8" stroke-width="1"/></g>
    <path class="sa-s-ink" d="M196 50 h24" stroke-width="1.8" stroke-dasharray="3 5" stroke-linecap="round"/><g transform="translate(252 46)"><path class="sa-f-yellow sa-s-ink" d="M0 -20 a15 15 0 0 1 9 27 v6 h-18 v-6 a15 15 0 0 1 9 -27 z" stroke-width="1.8"/><rect class="sa-f-grey sa-s-ink" x="-7" y="15" width="14" height="6" rx="2" stroke-width="1.5"/><path class="sa-s-ink" d="M-22 -18 l-6 -5 M22 -18 l6 -5 M0 -27 v-8" stroke-width="1.8" stroke-linecap="round"/></g>`],
};

// `open` is the shape whose detail is showing, or null
const storyGalleryState = { kind: 'All', back: null, open: null };

function storyBannerHTML(id) {
    const art = STORY_ART[id];
    if (!art) return '';
    return `<svg class="story-banner" viewBox="0 0 320 96" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"><rect class="sa-f-${art[0]}" width="320" height="96"/>${art[1]}</svg>`;
}

function storyGallery() {
    return document.getElementById('story-gallery');
}

// A shape opened in the gallery: what it is for, a step for each beat with
// questions to answer, a tip, what goes well with it, and the button that uses it.
function storyDetailHTML(shape, now, { colour = true } = {}) {
    const detail = storyShapeDetail(shape.id);
    if (!detail) return '';
    const chosen = shape.id === now.shape.id;
    const progress = shapeProgress(shape, now.beats);
    const have = progress.filter(beat => beat.has).length;
    const steps = shape.beats.map((name, index) => {
        const [what, ...questions] = detail.steps[index] || [''];
        return `<li class="story-detail-step${colour ? ` os-c${(index % 8) + 1}` : ''}"><span class="os-n" aria-hidden="true">${index + 1}</span>`
            + `<strong>${storyEscape(name)}.</strong> ${storyEscape(what)}`
            + (questions.length ? `<ul>${questions.map(q => `<li>${storyEscape(q)}</li>`).join('')}</ul>` : '') + '</li>';
    }).join('');
    const pairs = (detail.pairs || []).map(storyShape).filter(Boolean)
        .map(other => `<button type="button" class="story-detail-pair" data-gallery-open="${other.id}">${storyEscape(other.name)}</button>`).join('');
    const count = have ? `${have} of ${shape.beats.length} beats are in your script` : 'None of its beats are in your script yet';
    return `<aside id="story-detail" class="story-detail" aria-labelledby="story-detail-name">${storyBannerHTML(shape.id)}`
        + '<div class="story-detail-body">'
        + `<p class="story-detail-kind">${shape.kind}</p>`
        + `<h3 id="story-detail-name" class="story-detail-name" tabindex="-1">${storyEscape(shape.name)}</h3>`
        + `<p class="story-detail-promise">${storyEscape(detail.promise)}</p>`
        + `<p class="story-detail-idea">${storyEscape(detail.idea)}</p>`
        + `<div class="story-detail-fit"><p><strong>Good for</strong>${storyEscape(detail.good)}</p><p><strong>Less good for</strong>${storyEscape(detail.less)}</p></div>`
        + `<h4 class="story-detail-label">Work through it</h4><ol class="story-detail-steps">${steps}</ol>`
        + `<p class="story-detail-tip"><strong>Tip:</strong> ${storyEscape(detail.tip)}</p>`
        + (pairs ? `<h4 class="story-detail-label">Goes well with</h4><p class="story-detail-pairs">${pairs}</p>` : '')
        + '</div><div class="story-detail-foot">'
        + (chosen ? '<span class="story-in-use story-detail-in-use">In use</span>'
            : `<button type="button" class="btn btn-primary" data-story="shape" data-shape="${shape.id}">Use this shape</button>`)
        + '<button type="button" class="btn btn-light" data-gallery="detail-close">Close</button>'
        + `<span class="story-detail-count">${count}</span></div></aside>`;
}

function storyGalleryHTML(now) {
    const kinds = ['All', ...STORY_KINDS].map(kind => `<button type="button" class="story-gallery-kind" data-gallery-kind="${kind}" aria-pressed="${kind === storyGalleryState.kind}">${kind}</button>`).join('');
    const open = storyShape(storyGalleryState.open);
    const cards = shapesOfKind(storyGalleryState.kind).map((shape) => {
        const chosen = shape.id === now.shape.id;
        const shown = !!open && shape.id === open.id;
        return `<li><button type="button" class="story-gallery-card${chosen ? ' story-gallery-chosen' : ''}${shown ? ' story-gallery-open' : ''}" data-gallery-open="${shape.id}" aria-expanded="${shown}" aria-controls="story-detail">`
            + storyBannerHTML(shape.id)
            + (chosen ? '<span class="story-in-use">In use</span>' : '')
            + '<span class="story-gallery-text">'
            + `<span class="story-gallery-kind-name">${shape.kind}</span><span class="story-gallery-name">${storyEscape(shape.name)}</span>`
            + `<span class="story-shape-about">${storyEscape(shape.about)}</span>`
            + storyStepsHTML(shape) + '</span></button></li>';
    }).join('');
    return '<div class="story-gallery-head"><div><h2 id="story-gallery-title" class="story-gallery-title">Story shapes</h2>'
        + '<p class="story-gallery-lead">Pick the shape that fits this video. Click one to read more about it.</p></div>'
        + `<div class="story-gallery-kinds" role="group" aria-label="Kind of video">${kinds}</div>`
        + '<button type="button" class="btn btn-primary" data-gallery="close">Done</button></div>'
        + `<div class="story-gallery-main${open ? ' story-gallery-reading' : ''}"><ul class="story-gallery-grid">${cards}</ul>${open ? storyDetailHTML(open, now) : ''}</div>`;
}

// `focus`: 'detail' puts the focus on the opened shape's name, for a reader
// who came by keyboard; otherwise it stays on what had it.
function renderStoryGallery({ focus = null } = {}) {
    const gallery = storyGallery();
    if (!gallery || gallery.hidden) return;
    const active = document.activeElement && gallery.contains(document.activeElement) ? document.activeElement : null;
    const focused = active ? ['shape', 'galleryOpen', 'galleryKind', 'gallery'].map(key => [key, active.dataset[key]]).find(pair => pair[1]) : null;
    const scroll = gallery.querySelector('.story-gallery-grid')?.scrollTop || 0;
    gallery.innerHTML = storyGalleryHTML(storyNow());
    const grid = gallery.querySelector('.story-gallery-grid');
    if (grid) grid.scrollTop = scroll;
    const name = focus === 'detail' ? gallery.querySelector('#story-detail-name') : null;
    const again = focused && [...gallery.querySelectorAll('button')].find(el => el.dataset[focused[0]] === focused[1]);
    (name || again || gallery.querySelector('#story-detail-name') || gallery.querySelector('[data-gallery="close"]')).focus();
}

function openShapeDetail(id) {
    storyGalleryState.open = storyShape(id) ? id : null;
    // A shape of another kind than the one filtered for is still shown in the grid
    if (storyGalleryState.open && !shapesOfKind(storyGalleryState.kind).some(shape => shape.id === id)) storyGalleryState.kind = 'All';
    renderStoryGallery({ focus: 'detail' });
}

function closeShapeDetail() {
    const id = storyGalleryState.open;
    storyGalleryState.open = null;
    renderStoryGallery();
    const card = id && storyGallery().querySelector(`.story-gallery-card[data-gallery-open="${id}"]`);
    if (card) card.focus();
}

function onStoryGalleryClick(event) {
    const kind = event.target.closest('[data-gallery-kind]');
    const open = event.target.closest('[data-gallery-open]');
    const use = event.target.closest('[data-story="shape"]');
    const action = event.target.closest('[data-gallery]');
    if (kind) {
        storyGalleryState.kind = kind.dataset.galleryKind;
        renderStoryGallery();
    } else if (open) {
        if (open.classList.contains('story-gallery-open')) closeShapeDetail();
        else openShapeDetail(open.dataset.galleryOpen);
    } else if (use) {
        chooseStoryShape(use.dataset.shape);
    } else if (action && action.dataset.gallery === 'detail-close') {
        closeShapeDetail();
    } else if (action) {
        closeStoryGallery();
    }
}

// Escape closes; Tab stays inside while the gallery covers the page
function onStoryGalleryKey(event) {
    if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        // The opened shape first, then the gallery
        if (storyGalleryState.open) closeShapeDetail();
        else closeStoryGallery();
        return;
    }
    if (event.key !== 'Tab') return;
    const buttons = [...storyGallery().querySelectorAll('button')];
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
}

function openStoryGallery() {
    let gallery = storyGallery();
    if (!gallery) {
        gallery = document.createElement('div');
        gallery.id = 'story-gallery';
        gallery.className = 'story-gallery';
        gallery.setAttribute('role', 'dialog');
        gallery.setAttribute('aria-modal', 'true');
        gallery.setAttribute('aria-labelledby', 'story-gallery-title');
        gallery.addEventListener('click', onStoryGalleryClick);
        gallery.addEventListener('keydown', onStoryGalleryKey);
        document.body.append(gallery);
    }
    storyGalleryState.back = document.activeElement;
    storyGalleryState.kind = 'All';
    storyGalleryState.open = null;
    gallery.hidden = false;
    renderStoryGallery();
    const chosen = gallery.querySelector('.story-gallery-chosen');
    if (chosen) chosen.focus();
}

function closeStoryGallery() {
    const gallery = storyGallery();
    if (!gallery || gallery.hidden) return;
    gallery.hidden = true;
    gallery.innerHTML = '';
    const back = document.querySelector('#story-body [data-story="gallery"]') || storyGalleryState.back;
    if (back && typeof back.focus === 'function') back.focus();
}

function storyPanel() {
    return document.getElementById('story-panel');
}

function renderStoryPanel() {
    const panel = storyPanel();
    if (!panel || panel.hidden) return;
    const body = document.getElementById('story-body');
    const now = storyNow();
    const focused = document.activeElement && body.contains(document.activeElement)
        ? [document.activeElement.dataset.story, document.activeElement.dataset.beat || document.activeElement.dataset.shape] : null;
    const scroll = body.querySelector('.story-list')?.scrollTop || 0;
    panel.querySelectorAll('[data-story-tab]').forEach((tab) => {
        tab.setAttribute('aria-pressed', String(tab.dataset.storyTab === storyState.tab));
    });
    body.innerHTML = storyState.tab === 'shapes' ? storyShapesHTML(now) : storyCardsHTML(now);
    const list = body.querySelector('.story-list');
    if (list) list.scrollTop = scroll;
    if (focused) {
        const again = [...body.querySelectorAll(`[data-story="${focused[0]}"]`)]
            .find(el => (el.dataset.beat || el.dataset.shape) === focused[1]);
        if (again) again.focus();
    }
    // The outline marks where the suggested beat would go (script_outline.js)
    window.storySuggestion = now.suggestion
        ? { section: now.section >= 0 ? now.section : sectionForBeat(now.shape, now.suggestion, now.sections.length), name: now.suggestion } : null;
    if (typeof renderScriptOutline === 'function') renderScriptOutline();
}

async function storyRewrite(transform) {
    if (typeof rewriteScriptText !== 'function') return false;
    try {
        const changed = await rewriteScriptText(transform);
        renderStoryPanel();
        return changed;
    } catch (error) {
        console.error(error);
        if (typeof showToast === 'function') showToast("Couldn't save the script. Check your connection and try again.", 'error');
        return false;
    }
}

// Puts the caret on the beat's line and brings it into view
function showBeatInScript(name) {
    const editor = document.getElementById('markdown-editor');
    const beat = scriptBeats(storyScriptText()).find(item => beatKey(item.name) === beatKey(name));
    if (!editor || !beat) return;
    const offset = editor.value.split('\n').slice(0, beat.line).join('\n').length + (beat.line ? 1 : 0);
    editor.focus();
    editor.setSelectionRange(offset, offset + editor.value.split('\n')[beat.line].length);
    if (typeof scrollEditorToLine === 'function') scrollEditorToLine(editor, beat.line);
}

// Adds the beat at the caret, or under the section's heading when the caret
// has not been in the script yet. The caret stays on the words it was on, and
// the script scrolls only when the beat went somewhere out of sight.
async function addBeatFromPanel(name) {
    const editor = document.getElementById('markdown-editor');
    const { section } = storyNow();
    const caret = storyState.caret === null ? null : Math.min(storyState.caret, storyScriptText().length);
    const before = storyScriptText();
    const changed = await storyRewrite(text => (caret === null ? addBeat(text, section, name) : addBeatAt(text, caret, name)));
    if (!changed || !editor) return;
    const beat = scriptBeats(editor.value).find(item => beatKey(item.name) === beatKey(name) && item.section === Math.max(section, 0))
        || scriptBeats(editor.value).find(item => beatKey(item.name) === beatKey(name));
    if (!beat) return;
    const lineStart = editor.value.split('\n').slice(0, beat.line).join('\n').length + (beat.line ? 1 : 0);
    if (caret !== null) {
        const moved = lineStart <= caret ? caret + (editor.value.length - before.length) : caret;
        editor.focus({ preventScroll: true });
        editor.setSelectionRange(moved, moved);
        storyState.caret = moved;
    }
    const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 20;
    const top = beat.line * lineHeight;
    if ((top < editor.scrollTop || top > editor.scrollTop + editor.clientHeight - lineHeight * 2) && typeof scrollEditorToLine === 'function') {
        scrollEditorToLine(editor, beat.line);
    }
}

async function layOutChosenShape() {
    const now = storyNow();
    const missing = shapeProgress(now.shape, now.beats).filter(beat => !beat.has);
    if (!missing.length) return;
    if (now.text.trim() && typeof askConfirm === 'function') {
        const names = missing.map(beat => beat.name).join(', ');
        const ok = await askConfirm({
            title: 'Lay out the missing sections?',
            body: `This adds ${missing.length === 1 ? 'a section' : `${missing.length} sections`} where ${missing.length === 1 ? 'it belongs' : 'they belong'} in the story: ${names}. Nothing you have written changes.`,
            confirmLabel: 'Add sections',
            danger: false,
        });
        if (!ok) return;
    }
    await storyRewrite(text => layOutShape(text, chosenStoryShape()).text);
}

function onStoryClick(event) {
    const tab = event.target.closest('[data-story-tab]');
    if (tab) {
        storyState.tab = tab.dataset.storyTab;
        renderStoryPanel();
        return;
    }
    const button = event.target.closest('[data-story]');
    if (!button) return;
    const { story, beat, shape } = button.dataset;
    if (story === 'open') {
        storyState.open = storyState.open === beat ? null : beat;
        renderStoryPanel();
    } else if (story === 'skip') {
        storyState.skipped.add(beat);
        renderStoryPanel();
    } else if (story === 'add') {
        addBeatFromPanel(beat);
    } else if (story === 'remove') {
        storyRewrite(text => removeBeat(text, null, beat));
    } else if (story === 'settle') {
        storyRewrite(settleLooseBeats);
    } else if (story === 'show') {
        showBeatInScript(beat);
    } else if (story === 'shape') {
        chooseStoryShape(shape);
    } else if (story === 'gallery') {
        openStoryGallery();
    } else if (story === 'layout') {
        layOutChosenShape();
    }
}

// ---- The outline's Story tab (script_outline.js shows it) ----

// The page's shots in script order, with the line each starts on
function outlineStoryShots() {
    const text = storyScriptText();
    const list = typeof scenes !== 'undefined' ? scenes : [];
    const parsed = typeof parseMarkdownToScenes === 'function' ? parseMarkdownToScenes(text).cards.filter(card => card.type === 'shot') : [];
    const shots = [];
    list.forEach((scene) => {
        (scene.shots || []).forEach((shot) => {
            const from = parsed[shots.length];
            if (!from) return;
            shots.push({
                id: shot.id,
                group: list.indexOf(scene),
                shot: scene.shots.indexOf(shot),
                line: from.headerLine ?? from.sourceLines?.[0] ?? 0,
                seconds: shot.duration || (typeof DEFAULT_SHOT_SECONDS !== 'undefined' ? DEFAULT_SHOT_SECONDS : 3),
                section: typeof outlineSectionName === 'function' ? outlineSectionName(scene) : (scene.title || 'Untitled'),
                sectionId: scene.id,
                sectionShots: (scene.shots || []).length,
                title: typeof shotDisplayTitle === 'function' ? shotDisplayTitle(shot) : (shot.title || ''),
            });
        });
    });
    return shots;
}

function storyClock(seconds) {
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function storyShort(seconds) {
    return seconds < 60 ? `${seconds}s` : storyClock(seconds);
}

// The name field of a shot being added in the Story tab: { group, shot, beat, value }
// where the new shot will be shot `shot` of `group`. Not in the script until entered.
let storyAdding = null;
// While the tab is redrawn or the script written, the field's blur means nothing
let storyBusy = false;

// A beat's shots, a row each. A section with one shot is shown by its name and
// moves as a whole. A longer section's name heads its run of shots once, and each
// shot under it shows only its own name (or its type, when that is all it has).
// `beat` is the beat's name ('' before the first). With `write` the list is
// there even when empty, so a row can be dropped on a beat that has none.
function outlineStoryRowsHTML(row, { write = false } = {}) {
    const beat = row.name || '';
    const out = [];
    const field = '<li class="os-adding"><input type="text" class="outline-field" aria-label="Shot name" placeholder="Shot name" maxlength="255"></li>';
    const adding = storyAdding && beatKey(storyAdding.beat || '') === beatKey(beat) ? storyAdding : null;
    let heading = null; // the section whose name heads the rows above
    row.shots.forEach((shot) => {
        const place = `data-group="${shot.group}" data-shot="${shot.shot}"`;
        if (shot.sectionShots > 1 && heading !== shot.sectionId) {
            out.push(`<li class="os-group"><button type="button" class="os-group-name" data-scene-id="${shot.sectionId}">`
                + `<span class="os-section">${storyEscape(shot.section)}</span></button></li>`);
        }
        heading = shot.sectionShots > 1 ? shot.sectionId : null;
        if (shot.sectionShots === 1) {
            out.push(`<li ${place} data-kind="section"><button type="button" class="os-shot" data-scene-id="${shot.sectionId}" data-cards="${shot.id}">`
                + `<span class="os-section">${storyEscape(shot.section)}</span><span class="os-when">${storyShort(shot.seconds)}</span></button></li>`);
        } else {
            out.push(`<li ${place} data-kind="shot"><button type="button" class="os-shot os-in-group" data-card-id="${shot.id}" data-cards="${shot.id}">`
                + `<span class="os-title">${storyEscape(shot.title || 'Shot')}</span><span class="os-when">${storyShort(shot.seconds)}</span></button></li>`);
        }
        if (adding && adding.group === shot.group && adding.shot === shot.shot + 1) out.push(field);
    });
    return out.length || write ? `<ul class="os-shots" data-beat="${storyEscape(beat)}">${out.join('')}</ul>` : '';
}

function outlineStoryHTML(text, shape, shots, { write = true, sections = [] } = {}) {
    const structure = storyStructure(text, shape, shots);
    const colour = row => (row.number ? `os-c${((row.number - 1) % 8) + 1}` : 'os-c0');
    const head = `<p class="os-shape"><span>${storyEscape(shape.name)}</span><button type="button" class="os-change" data-os="change">Change</button></p>`;
    const bar = structure.total
        ? `<div class="os-bar" aria-hidden="true">${structure.parts.map(part => `<span class="os-part ${colour(part.row)}" data-grow="${part.seconds}"></span>`).join('')}</div>`
            + `<p class="os-bar-names" aria-hidden="true">${[...new Set(structure.parts.map(part => part.row.name).filter(Boolean))].map(name => `<span>${storyEscape(name)}</span>`).join('')}</p>`
        : '';
    let offered = false;
    const rowHTML = (row) => {
        const number = `<span class="os-n" aria-hidden="true">${row.number || ''}</span>`;
        if (!row.has) {
            const card = storyCard(row.name);
            const fits = sectionForBeat(shape, row.name, sections.length);
            const first = !offered;
            offered = true;
            const missing = card?.missing || '';
            const where = first && fits >= 0 ? ` It would fit in “${storyEscape(sections[fits].title || 'Untitled')}”.` : '';
            const note = first && where ? `${storyEscape(missing.split('. ')[0].replace(/\.$/, ''))}.${where}` : storyEscape(missing);
            const add = first && write
                ? `<button type="button" class="os-add" data-os="add" data-beat="${storyEscape(row.name)}" data-section="${fits}">${fits >= 0 ? `Add to ${storyEscape(sections[fits].title || 'Untitled')}` : 'Add this beat'}</button>` : '';
            return `<li class="os-beat os-missing">${number}<div class="os-head"><span class="os-name">${storyEscape(row.name)}</span><span class="os-when">missing</span></div>`
                + (note ? `<p class="os-note">${note}</p>` : '') + add + outlineStoryRowsHTML(row, { write }) + '</li>';
        }
        const when = row.seconds ? `${storyClock(row.start)} · ${storyShort(row.seconds)}` : 'no shots yet';
        return `<li class="os-beat ${colour(row)}">${number}<div class="os-head"><span class="os-name">${storyEscape(row.name)}</span><span class="os-when">${when}</span></div>`
            + outlineStoryRowsHTML(row, { write }) + '</li>';
    };
    const lead = structure.lead.shots.length
        ? `<li class="os-beat os-c0 os-lead"><span class="os-n" aria-hidden="true"></span><div class="os-head"><span class="os-name">Before the first beat</span><span class="os-when">${storyShort(structure.lead.seconds)}</span></div>${outlineStoryRowsHTML(structure.lead, { write })}</li>` : '';
    const named = structure.rows.filter(row => row.number);
    const others = structure.rows.filter(row => !row.number);
    const pace = pacingNote(structure, shape);
    return head + bar
        + (shots.length ? '' : '<p class="os-note">Write a shot or two and the story shows here.</p>')
        + `<ol class="os-beats">${lead}${named.map(rowHTML).join('')}</ol>`
        + (others.length ? `<p class="os-label">Other beats in the script</p><ul class="os-beats">${others.map(rowHTML).join('')}</ul>` : '')
        + (pace ? `<div class="os-pace"><strong>How it is paced</strong>${storyEscape(pace)}</div>` : '')
        + (write && shots.length ? '<p class="os-keys"><span><kbd>Enter</kbd> on a row adds a shot under it</span><span>Drag a row to move it, or onto another beat</span></p>' : '');
}

function markOutlineStoryCurrent() {
    const view = document.getElementById('outline-story');
    if (!view) return;
    const id = typeof playheadCue !== 'undefined' && playheadCue ? String(playheadCue.card_id) : null;
    view.querySelectorAll('.os-shot').forEach((row) => {
        const current = id !== null && (row.dataset.cards.split(',').includes(id) || row.dataset.sceneId === id);
        row.classList.toggle('is-current', current);
        if (current) row.setAttribute('aria-current', 'true');
        else row.removeAttribute('aria-current');
    });
}

function onOutlineStoryClick(event) {
    const row = event.target.closest('.os-shot');
    const action = event.target.closest('[data-os]');
    const group = event.target.closest('.os-group-name');
    if (group) {
        if (typeof showFilmstripScene === 'function') showFilmstripScene(Number(group.dataset.sceneId));
    } else if (row) {
        if (row.dataset.cardId && typeof showFilmstripShot === 'function') showFilmstripShot(Number(row.dataset.cardId));
        else if (typeof showFilmstripScene === 'function') showFilmstripScene(Number(row.dataset.sceneId));
        // Showing it in the script takes the keyboard there; the row keeps it, so Enter adds under it
        const again = document.querySelector(`#outline-story .os-shot[data-cards="${row.dataset.cards}"]`);
        if (again) again.focus({ preventScroll: true });
    } else if (action && action.dataset.os === 'change') {
        openStoryGallery();
    } else if (action && action.dataset.os === 'add') {
        const { beat, section } = action.dataset;
        storyRewrite(text => addBeat(text, Number(section), beat)).then(() => renderOutlineStory());
    }
}

// One edit of the script from the Story tab, on its text
async function storyTabEdit(transform) {
    if (typeof editScript !== 'function') return false;
    storyBusy = true;
    try {
        return await editScript((groups, find, script) => {
            const text = transform(joinScriptGroups(script));
            if (text === null || text === undefined) return false;
            Object.assign(script, splitScriptGroups(text));
            return true;
        });
    } catch (error) {
        console.error(error);
        return false;
    } finally {
        storyBusy = false;
    }
}

function storyTabFailed() {
    if (typeof showToast === 'function') showToast("Couldn't change the script from the outline. Check your connection and try again.", 'error');
}

// Enter on a row: a new shot under it, named in place
function startStoryAdding(row) {
    const item = row.closest('li');
    const list = row.closest('.os-shots');
    if (!item || !list || !storyCanWrite()) return;
    storyAdding = { group: Number(item.dataset.group), shot: Number(item.dataset.shot) + 1, beat: list.dataset.beat || null, value: '' };
    renderOutlineStory();
}

function stopStoryAdding() {
    const adding = storyAdding;
    storyAdding = null;
    renderOutlineStory();
    const back = adding && document.querySelector(`#outline-story li[data-group="${adding.group}"][data-shot="${adding.shot - 1}"] .os-shot`);
    if (back) back.focus();
}

// Saves the new shot into the script. With `next`, another field follows it.
async function finishStoryAdding({ next }) {
    const adding = storyAdding;
    const field = document.querySelector('#outline-story .outline-field');
    if (!adding) return;
    const name = (field ? field.value : adding.value).trim();
    if (!name) {
        if (!next) stopStoryAdding();
        return;
    }
    storyAdding = next ? { ...adding, shot: adding.shot + 1, value: '' } : null;
    const camera = typeof newShotTitle === 'function' ? newShotTitle() : 'SHOT';
    const saved = await storyTabEdit(text => addStoryShot(text, adding.group, adding.shot, name, adding.beat, camera));
    if (!saved) {
        storyAdding = null;
        storyTabFailed();
    }
    renderOutlineStory();
}

function onOutlineStoryKeydown(event) {
    const field = event.target.closest('.outline-field');
    if (field) {
        event.stopPropagation();
        if (event.key === 'Enter') {
            event.preventDefault();
            finishStoryAdding({ next: true });
        } else if (event.key === 'Escape' || (event.key === 'Backspace' && !field.value)) {
            event.preventDefault();
            stopStoryAdding();
        }
        return;
    }
    const row = event.target.closest('.os-shot');
    if (row && event.key === 'Enter' && storyCanWrite()) {
        event.preventDefault();
        startStoryAdding(row);
    }
}

// A row dropped somewhere else: moved in the script, and given the beat of the list it is now in
async function onStoryRowDropped(event) {
    const { item, from, to } = event;
    if (from === to && event.oldIndex === event.newIndex) return;
    const place = (li) => (li && li.dataset.group !== undefined ? { group: Number(li.dataset.group), shot: Number(li.dataset.shot) } : null);
    const row = { ...place(item), section: item.dataset.kind === 'section' };
    const where = { after: place(item.previousElementSibling), before: place(item.nextElementSibling), beat: to.dataset.beat || null };
    const saved = await storyTabEdit(text => moveStoryRow(text, row, where));
    if (!saved) storyTabFailed();
    // Back to what the script says, moved or not
    renderOutlineStory();
}

let storySortables = [];

function initStorySortables(view) {
    storySortables.forEach(sortable => sortable.destroy());
    storySortables = [];
    if (typeof Sortable === 'undefined' || !storyCanWrite() || storyAdding) return;
    view.querySelectorAll('.os-shots').forEach((list) => {
        storySortables.push(new Sortable(list, {
            group: 'os-shots',
            animation: 150,
            draggable: 'li:not(.os-group)', // a section's name heading its shots stays put
            ghostClass: 'sortable-ghost',
            emptyInsertThreshold: 12,
            onEnd: onStoryRowDropped,
        }));
    });
}

// Draws the Story tab of the outline. script_outline.js calls it with every redraw.
function renderOutlineStory() {
    const view = document.getElementById('outline-story');
    if (!view || view.hidden) return;
    if (!view.dataset.ready) {
        view.dataset.ready = 'true';
        view.addEventListener('click', onOutlineStoryClick);
        view.addEventListener('keydown', onOutlineStoryKeydown);
        view.addEventListener('focusout', (event) => {
            if (event.target.closest('.outline-field') && !storyBusy && storyAdding) finishStoryAdding({ next: false });
        });
        view.addEventListener('input', (event) => {
            if (event.target.closest('.outline-field') && storyAdding) storyAdding.value = event.target.value;
        });
    }
    const text = storyScriptText();
    const focused = view.contains(document.activeElement) ? document.activeElement : null;
    const key = focused ? ['cards', 'os'].map(name => [name, focused.dataset[name]]).find(pair => pair[1]) : null;
    const wasBusy = storyBusy;
    storyBusy = true;
    view.innerHTML = outlineStoryHTML(text, chosenStoryShape(), outlineStoryShots(), { write: storyCanWrite(), sections: scriptSections(text) });
    view.querySelectorAll('.os-part').forEach((part) => { part.style.flexGrow = part.dataset.grow; });
    const field = view.querySelector('.outline-field');
    if (storyAdding && !field) storyAdding = null; // its row is gone
    if (field) {
        field.value = storyAdding.value;
        if (!wasBusy) field.focus();
    } else {
        const again = key && [...view.querySelectorAll('button')].find(el => el.dataset[key[0]] === key[1]);
        if (again) again.focus();
    }
    storyBusy = wasBusy;
    initStorySortables(view);
    markOutlineStoryCurrent();
}

let storyCaretTimer = null;
function noteStoryCaret() {
    const editor = document.getElementById('markdown-editor');
    if (!editor || !storyPanel() || storyPanel().hidden) return;
    clearTimeout(storyCaretTimer);
    storyCaretTimer = setTimeout(() => {
        // While a button in the panel has the focus the caret has not moved
        if (document.activeElement === editor) {
            storyState.caret = editor.selectionStart;
            storyState.section = sectionAtOffset(editor.value, editor.selectionStart);
        }
        renderStoryPanel();
    }, 150);
}

function initStoryPanel() {
    const panel = storyPanel();
    const editor = document.getElementById('markdown-editor');
    if (!panel || panel.dataset.ready) return;
    panel.dataset.ready = 'true';
    panel.addEventListener('click', onStoryClick);
    if (editor) {
        ['input', 'keyup', 'click', 'focus'].forEach(type => editor.addEventListener(type, noteStoryCaret));
        storyState.section = sectionAtOffset(editor.value, editor.selectionStart);
    }
    renderStoryPanel();
}

if (typeof document !== 'undefined') {
    initStoryPanel();
    // The beat lines in the script take their numbers from the chosen shape now
    if (typeof redrawScriptHighlight === 'function') redrawScriptHighlight();
}
