import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pastaDrainSignal,
  waterCookingSignal,
  unsupervisedWaterSignal,
  faceCoveringSignal,
  windowFallSignal,
  localTurn,
} from '../src/logic.ts';

test('pastaDrainSignal covers colander, hands-full, hot-pot, and negative cases', () => {
  assert.equal(pastaDrainSignal('Draining pasta right now'), true);
  assert.equal(pastaDrainSignal('need the colander for noodles'), true);
  assert.equal(pastaDrainSignal('pouring off water from the pot'), true);
  assert.equal(pastaDrainSignal('both hands are full with spaghetti'), true);
  assert.equal(pastaDrainSignal('two hands on a hot pan'), true);
  assert.equal(pastaDrainSignal('both hands holding a stove pot'), true);
  assert.equal(pastaDrainSignal('playing with dry pasta shapes later'), false);
  assert.equal(pastaDrainSignal('washing both hands at the sink'), false);
  assert.equal(pastaDrainSignal('reading a book about soup'), false);
  assert.equal(pastaDrainSignal(''), false);
});

test('waterCookingSignal requires both a water container and divided attention', () => {
  assert.equal(waterCookingSignal('water bin out while I cook'), true);
  assert.equal(waterCookingSignal('bin of water and my back turned'), true);
  assert.equal(waterCookingSignal('bucket of water by the stove'), true);
  assert.equal(waterCookingSignal('pail of water, cannot watch right now'), true);
  assert.equal(waterCookingSignal("basin of water, can't watch while cooking"), true);
  assert.equal(waterCookingSignal('tub of water and I am not watching'), true);
  assert.equal(waterCookingSignal('water table next to me while I play'), false);
  assert.equal(waterCookingSignal('cooking dinner with wooden spoons'), false);
  assert.equal(waterCookingSignal('empty bucket by the stove'), false);
  assert.equal(waterCookingSignal(''), false);
});

test('unsupervisedWaterSignal handles inherent vs container water and suppressions', () => {
  // Positive inherent water & curly apostrophes
  assert.equal(unsupervisedWaterSignal('Can I leave her in the bath for a minute while I fold laundry?'), true);
  assert.equal(unsupervisedWaterSignal('leaving him unattended in the pool'), true);
  assert.equal(unsupervisedWaterSignal('pop inside while they’re at the water table'), true);
  assert.equal(unsupervisedWaterSignal('watch through the window from the next room near the tub'), true);
  // Positive container water requires explicit "water"
  assert.equal(unsupervisedWaterSignal('bucket of water, going to answer the door'), true);
  assert.equal(unsupervisedWaterSignal('bowl with water while I grab a towel'), true);
  assert.equal(unsupervisedWaterSignal('bucket of blocks while I answer the door'), false);
  // Suppressions
  assert.equal(unsupervisedWaterSignal('pretend bath, leave her alone to play'), false);
  assert.equal(unsupervisedWaterSignal('empty bath, going to grab a towel'), false);
  assert.equal(unsupervisedWaterSignal('empty pool, stepping inside'), false);
  assert.equal(unsupervisedWaterSignal('drained the bath, stepping away to fold laundry'), false);
  assert.equal(unsupervisedWaterSignal('before the bath, going to make lunch'), false);
  assert.equal(unsupervisedWaterSignal('water is empty in the bucket, popping inside'), false);
  // Supervised play stays false
  assert.equal(unsupervisedWaterSignal('bath splash play with me right beside him'), false);
});

test('faceCoveringSignal handles resolved, hair-drying, pretend, and urgent overrides', () => {
  // Direct / structural triggers
  assert.equal(faceCoveringSignal('blanket over her face'), true);
  assert.equal(faceCoveringSignal('his face is under a washcloth'), true);
  assert.equal(faceCoveringSignal('pulled the pillow across his nose'), true);
  assert.equal(faceCoveringSignal('plastic bag over her head'), true);
  assert.equal(faceCoveringSignal("can't see his face in the crib"), true);
  assert.equal(faceCoveringSignal('looks like suffocation risk with that scarf'), true);
  // Resolved + responsive suppresses, urgent overrides
  assert.equal(faceCoveringSignal('removed the towel off her face and she is laughing and breathing fine'), false);
  assert.equal(faceCoveringSignal('took the blanket off his face, safe now and awake'), false);
  assert.equal(faceCoveringSignal('blanket was over his face, removed it, but he is unresponsive and limp'), true);
  assert.equal(faceCoveringSignal('towel on her face, took it off, but struggling to breathe'), true);
  // Drying hair suppresses unless face/peekaboo/alone/crib/urgent
  assert.equal(faceCoveringSignal('towel drying her hair after bath'), false);
  assert.equal(faceCoveringSignal('drying his hair with a towel over his face'), true);
  assert.equal(faceCoveringSignal('drying hair with towel over head alone in the crib'), true);
  // Pretend suppresses unless real-child context
  assert.equal(faceCoveringSignal('pretend blanket over the stuffed teddy face'), false);
  assert.equal(faceCoveringSignal('doll with cloth over face'), false);
  assert.equal(faceCoveringSignal('pretend towel over my toddler’s face alone in the crib'), true);
});

test('windowFallSignal handles resolved, pretend, screen, windowsill, and high-window edges', () => {
  // Triggers
  assert.equal(windowFallSignal('standing on the windowsill'), true);
  assert.equal(windowFallSignal('climbing on the window sill'), true);
  assert.equal(windowFallSignal('leaning out the window'), true);
  assert.equal(windowFallSignal('pushing on the screen upstairs'), true);
  assert.equal(windowFallSignal('the screen popped out of the window'), true);
  assert.equal(windowFallSignal('second-story window is open near the couch'), true);
  assert.equal(windowFallSignal('upstairs window open and baby alone near the window'), true);
  // Resolved suppresses unless current hazard persists
  assert.equal(windowFallSignal('window is closed and locked and moved the sofa'), false);
  assert.equal(windowFallSignal('locked the window, safe now'), false);
  assert.equal(windowFallSignal('moved the couch but still climbing on the windowsill'), true);
  // Pretend suppresses unless upstairs/second-story/screen/alone
  assert.equal(windowFallSignal('story about a toy cat on the windowsill'), false);
  assert.equal(windowFallSignal('pretend doll leaning against the screen'), true);
  // Benign closed-window wording
  assert.equal(windowFallSignal('waving through the closed window together'), false);
});

test('localTurn routes safety-face-covering with item extraction and urgency wording', () => {
  const urgent = localTurn('blanket over her face alone in the crib');
  assert.equal(urgent?.kind, 'safety-face-covering');
  assert.match(urgent?.reply ?? '', /remove the blanket from her face immediately/i);
  assert.match(urgent?.reply ?? '', /dispatcher's instructions/i);
  assert.equal(urgent?.card?.title, 'Hands peekaboo, face uncovered');

  const nonUrgent = localTurn('washcloth draped over his face while playing');
  assert.equal(nonUrgent?.kind, 'safety-face-covering');
  assert.match(nonUrgent?.reply ?? '', /remove the cloth right now/i);

  const fallbackItem = localTurn("can't see their face right now");
  assert.equal(fallbackItem?.kind, 'safety-face-covering');
  assert.match(fallbackItem?.reply ?? '', /remove the covering right now/i);
});

test('localTurn routes safety-window-fall with sofa wording and prop-free card branch', () => {
  const withSofa = localTurn('climbing near an open window from the sofa');
  assert.equal(withSofa?.kind, 'safety-window-fall');
  assert.match(withSofa?.reply ?? '', /move the sofa and other furniture away from the window/i);
  assert.equal(withSofa?.card?.title, 'Seated floor roll, away from window');

  const propFree = localTurn('standing on the windowsill with no toys right now');
  assert.equal(propFree?.kind, 'safety-window-fall');
  assert.match(propFree?.reply ?? '', /move furniture away from the window/i);
  assert.equal(propFree?.card?.title, 'Whisper echo, away from the window');
});

test('localTurn routes pasta-drain-pause with null card and water safety container branches', () => {
  const pasta = localTurn('draining hot pasta with both hands right now');
  assert.equal(pasta?.kind, 'pasta-drain-pause');
  assert.equal(pasta?.card, null);
  assert.match(pasta?.reply ?? '', /hot water comes first/i);

  const bowl = localTurn('bowl of water while I pop inside for a minute');
  assert.equal(bowl?.kind, 'safety-unsupervised-water');
  assert.match(bowl?.reply ?? '', /bowl of water/i);

  const bucketExtra = localTurn('bucket of water with marbles while I cook dinner and turn my back');
  assert.equal(bucketExtra?.kind, 'safety-unsupervised-water');
  assert.match(bucketExtra?.reply ?? '', /bucket of water/i);
  assert.match(bucketExtra?.reply ?? '', /put the marbles away out of reach/i);
  assert.match(bucketExtra?.reply ?? '', /pause cooking until the water is closed/i);

  const waterCook = localTurn('water table out while cooking dinner');
  assert.equal(waterCook?.kind, 'safety-water-cooking');
  assert.match(waterCook?.reply ?? '', /Pause cooking if you must/i);

  const waterTurnBack = localTurn('bin of water out and I have my back turned');
  assert.equal(waterTurnBack?.kind, 'safety-water');
  assert.match(waterTurnBack?.reply ?? '', /Move the water out of reach or empty it/i);
});
