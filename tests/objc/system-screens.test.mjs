import {test} from 'vite-plus/test';
import assert from 'node:assert/strict';
import {endWhenShown} from '../../src/runtime/ios/services/host.ts';
import {serviceApp} from './service-app.mjs';
import {withFiles} from './file-system.mjs';
import {constant, withFramework} from './framework.mjs';
import {doubleBits} from '../../src/runtime/ios/abi/scalars.ts';

const words = value => { const bits = doubleBits(value); return [Number(bits & 0xffffffffn), Number(bits >> 32n)]; };
const double = bits => new Float64Array(new BigUint64Array([bits]).buffer)[0];
const calendar = async (t, selectors) => withFramework(await serviceApp(t, selectors, withFiles), 'Calendar and preview screens');
const present = async (x, controller) => {
  await x.send(x.state.root, 'presentViewController:animated:completion:', controller, 0, 0);
  await x.turn();
};
const subviewText = async (x, controller) => {
  const views = await x.send(await x.send(controller, 'view'), 'subviews');
  return x.text(await x.send(await x.send(views, 'objectAtIndex:', 0), 'text'));
};

test('an alarm is at a date or an offset, whichever was set last', async t => {
  const x = await calendar(t);
  const alarm = await x.send(x.cls('EKAlarm'), 'alarmWithRelativeOffset:', ...words(-900));
  assert.equal(double(await x.send(alarm, 'relativeOffset')), -900);
  const date = await x.send(x.cls('NSDate'), 'date');
  await x.send(alarm, 'setAbsoluteDate:', date);
  assert.equal(double(await x.send(alarm, 'relativeOffset')), 0);
  const copy = await x.send(alarm, 'copy');
  await x.send(alarm, 'setRelativeOffset:', ...words(60));
  assert.equal(await x.send(alarm, 'absoluteDate'), 0);
  assert.equal(await x.send(await x.send(copy, 'absoluteDate'), 'isEqualToDate:', date), 1);
});

test('a recurrence rule keeps its days and its end', async t => {
  const x = await calendar(t);
  const day = await x.send(x.cls('EKRecurrenceDayOfWeek'), 'dayOfWeek:weekNumber:', 2, -1);
  const end = await x.send(x.cls('EKRecurrenceEnd'), 'recurrenceEndWithOccurrenceCount:', 5);
  const rule = await x.make('EKRecurrenceRule',
    'initRecurrenceWithFrequency:interval:daysOfTheWeek:daysOfTheMonth:monthsOfTheYear:weeksOfTheYear:daysOfTheYear:setPositions:end:',
    2, 3, await x.array([day]), 0, 0, 0, 0, 0, end);
  assert.equal(await x.send(rule, 'frequency'), 2);
  assert.equal(await x.send(rule, 'interval'), 3);
  const kept = await x.send(await x.send(rule, 'daysOfTheWeek'), 'objectAtIndex:', 0);
  assert.equal(await x.send(kept, 'dayOfTheWeek'), 2);
  assert.equal((await x.send(kept, 'weekNumber')) | 0, -1);
  assert.equal(await x.send(await x.send(rule, 'recurrenceEnd'), 'occurrenceCount'), 5);
  assert.equal(await x.send(await x.send(rule, 'recurrenceEnd'), 'endDate'), 0);
  await assert.rejects(x.make('EKRecurrenceRule', 'initRecurrenceWithFrequency:interval:end:', 0, 0, 0));
});

test('calendar screens end as cancelled without access to a calendar', async t => {
  const x = await calendar(t, ['eventEditViewController:didCompleteWithAction:', 'calendarChooserDidCancel:']);
  const editor = await x.make('EKEventEditViewController');
  await x.send(editor, 'setEditViewDelegate:', x.state.observer);
  await present(x, editor);
  assert.deepEqual(x.calls.map(([pc, args]) => [pc, args[2], args[3]]), [[x.selectorFor(0), editor, 0]]);
  await x.send(x.state.root, 'dismissViewControllerAnimated:completion:', 0, 0);
  await x.turn();
  const chooser = await x.make('EKCalendarChooser', 'initWithSelectionStyle:displayStyle:eventStore:', 1, 0, 0);
  assert.equal(await x.send(chooser, 'selectionStyle'), 1);
  await x.send(chooser, 'setDelegate:', x.state.observer);
  await present(x, chooser);
  assert.equal(x.calls.at(-1)[0], x.selectorFor(1));
  assert.equal(await constant(x, '_EKEventStoreChangedNotification'), 'EKEventStoreChangedNotification');
});

test('an event screen shows the event and closes with Done', async t => {
  const x = await calendar(t, ['eventViewController:didCompleteWithAction:']);
  const event = await x.send(x.cls('EKEvent'), 'eventWithEventStore:', 0);
  await x.send(event, 'setTitle:', await x.str('Race day'));
  await x.send(event, 'setLocation:', await x.str('Track 2'));
  const screen = await x.make('EKEventViewController');
  await x.send(screen, 'setEvent:', event);
  await x.send(screen, 'setDelegate:', x.state.observer);
  await present(x, screen);
  assert.equal(await subviewText(x, screen), 'Race day\nTrack 2');
  await x.send(screen, '_closeSystemScreen:', 0);
  assert.equal(x.calls.at(-1)[0], x.selectorFor(0));
});

test('a preview shows a text file and says which files it can show', async t => {
  const x = await calendar(t, ['numberOfPreviewItemsInPreviewController:', 'previewController:previewItemAtIndex:', 'previewControllerDidDismiss:']);
  const url = async path => x.send(x.cls('NSURL'), 'fileURLWithPath:', await x.str(path));
  await x.send(await x.str('Hello, rules'), 'writeToFile:atomically:encoding:error:', await x.str('/tmp/rules.txt'), 0, 4, 0);
  const item = await url('/tmp/rules.txt');
  await x.send(item, 'retain');
  x.hooks.set(x.selectorFor(0), () => 1);
  x.hooks.set(x.selectorFor(1), () => item);
  const cls = x.cls('QLPreviewController');
  assert.equal(await x.send(cls, 'canPreviewItem:', item), 1);
  assert.equal(await x.send(cls, 'canPreviewItem:', await url('/tmp/level.dat')), 0);
  const preview = await x.make('QLPreviewController');
  await x.send(preview, 'setDataSource:', x.state.observer);
  await x.send(preview, 'setDelegate:', x.state.observer);
  assert.equal(await x.send(preview, 'currentPreviewItem'), item);
  await present(x, preview);
  assert.equal(await subviewText(x, preview), 'Hello, rules');
  await x.send(preview, 'reloadData');
  assert.equal(await x.send(await x.send(await x.send(preview, 'view'), 'subviews'), 'count'), 2);
  await x.send(preview, '_closeSystemScreen:', 0);
  assert.equal(x.calls.at(-1)[0], x.selectorFor(2));
});

test('there is no reading list, though web addresses would suit one', async t => {
  const x = await calendar(t);
  const cls = x.cls('SSReadingList'), url = async text => x.send(x.cls('NSURL'), 'URLWithString:', await x.str(text));
  assert.equal(await x.send(cls, 'defaultReadingList'), 0);
  assert.equal(await x.send(cls, 'supportsURL:', await url('https://example.com/a')), 1);
  assert.equal(await x.send(cls, 'supportsURL:', await url('ftp://example.com/a')), 0);
});

test('choosing a contact is cancelled, and an app\'s own person can be shown', async t => {
  const x = await withFramework(await serviceApp(t, ['peoplePickerNavigationControllerDidCancel:', 'unknownPersonViewController:didResolveToPerson:']), 'AddressBook');
  const picker = await x.make('ABPeoplePickerNavigationController');
  await x.send(picker, 'setPeoplePickerDelegate:', x.state.observer);
  await present(x, picker);
  assert.deepEqual(x.calls.map(([pc, args]) => [pc, args[2]]), [[x.selectorFor(0), picker]]);
  await x.send(x.state.root, 'dismissViewControllerAnimated:completion:', 0, 0);
  await x.turn();
  const person = await x.f('_ABPersonCreate');
  await x.f('_ABRecordSetValue', person, 0, await x.str('Ada'), 0);
  const phones = await x.f('_ABMultiValueCreateMutable', 0x101);
  await x.f('_ABMultiValueAddValueAndLabel', phones, await x.str('555 0100'), 0, 0);
  await x.f('_ABRecordSetValue', person, 3, phones, 0);
  const screen = await x.make('ABUnknownPersonViewController');
  await x.send(screen, 'setDisplayedPerson:', person);
  await x.send(screen, 'setMessage:', await x.str('Met in a match'));
  await x.send(screen, 'setUnknownPersonViewDelegate:', x.state.observer);
  await present(x, screen);
  assert.equal(await subviewText(x, screen), 'Ada\nMet in a match\n555 0100');
  await x.send(screen, '_closeSystemScreen:', 0);
  assert.deepEqual(x.calls.at(-1)[1].slice(2, 4), [screen, 0]);
});

test('a screen that is released right after it appeared lives until it has ended', async t => {
  const x = await withFramework(await serviceApp(t, ['peoplePickerNavigationControllerDidCancel:']), 'AddressBook');
  const heard = [];
  x.hooks.set(x.selectorFor(0), async args => { heard.push(await x.send(args[2], 'isKindOfClass:', x.cls('ABPeoplePickerNavigationController'))); });
  const listened = await x.make('ABPeoplePickerNavigationController'), alone = await x.make('ABPeoplePickerNavigationController');
  await x.send(listened, 'setPeoplePickerDelegate:', x.state.observer);
  for (const picker of [listened, alone]) {
    await x.send(picker, 'viewDidAppear:', 0);
    await x.send(picker, 'release');
  }
  await x.turn();
  assert.deepEqual(heard, [1]);
});

test('a screen is let go of when its delegate throws', async () => {
  const tasks = [], log = [];
  let appeared;
  endWhenShown({
    method: (_class, _meta, _selector, body) => { appeared = body; }, later: task => tasks.push(task),
    retain: self => (log.push(`retain ${self}`), self), release: async self => log.push(`release ${self}`),
    send: async () => { throw new Error('broken'); },
  }, 'Screen', () => 5, 'ended:');
  appeared(1);
  await assert.rejects(tasks[0](), /broken/);
  assert.deepEqual(log, ['retain 1', 'release 1']);
});
