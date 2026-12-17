import test from 'node:test';
import assert from 'node:assert/strict';
import {pageHasDate,recordDates,datesNotOnPages} from '../scripts/rssd-record-dates.mjs';

test('a day is found in the ways pages write it',()=>{
 for(const text of ['截止日期：2027-01-15。','2027/1/15 17:00','2027.01.15','2027 年 1 月 15 日','２０２７年１月１５日','15.01.2027','1/15/2027','15/1/2027',
  'Deadline: 15 January 2027','closes on January 15, 2027','Jan. 15, 2027','15th of January 2027','15-Jan-2027'])
  assert.ok(pageHasDate(text,'2027-01-15'),text);
});

test('a near miss is not taken for the day',()=>{
 for(const text of ['2027-01-151','12027-01-15 is not it','2027年1月16日','January 15, 2026','15 June 2027','2017-01-15','115 January 2027'])
  assert.ok(!pageHasDate(text,'2027-01-15'),text);
});

test('a day kept every year may be found without its year',()=>{
 assert.ok(!pageHasDate('每年3月14日是国际数学日','2027-03-14'));
 assert.ok(pageHasDate('每年3月14日是国际数学日','2027-03-14',{yearly:true}));
 assert.ok(pageHasDate('celebrated on 14 March each year','2027-03-14',{yearly:true}));
 assert.ok(pageHasDate('held every March 14','2027-03-14',{yearly:true}));
 assert.ok(!pageHasDate('on 3月15日','2027-03-14',{yearly:true}));
});

test('a record lists the days it states, and those no page carries',()=>{
 assert.deepEqual(recordDates('history',{year:1831,dateKey:'12-27'}),[{label:'发生日期',iso:'1831-12-27',yearly:false}]);
 const window={start:'2026-10-01',end:'2026-12-10',dateType:'window'};
 assert.equal(recordDates('year',window).length,2);
 assert.deepEqual(datesNotOnPages('year',window,[{url:'a',text:'募集期間：2026年10月1日から'}]),[{label:'end',iso:'2026-12-10'}]);
 assert.deepEqual(datesNotOnPages('year',window,[{url:'a',text:'2026年10月1日'},{url:'b',text:'締切 2026年12月10日 正午'}]),[]);
 assert.deepEqual(datesNotOnPages('year',{start:'2027-03-14',end:'2027-03-14',dateType:'observance',recurrence:{frequency:'yearly',monthDay:'03-14'}},[{url:'a',text:'每年3月14日'}]),[]);
 assert.deepEqual(datesNotOnPages('history',{year:1831,dateKey:'12-27'},[{url:'a',text:'Darwin sailed on 27 December 1831.'}]),[]);
});

test('a notice that names its year once and then writes days alone',()=>{
 const notice='2026年秋季学期开学安排：老生定于9月5日- 9月6日（周六、周日）报到注册；新生8月29日至30日报到。';
 assert.ok(pageHasDate(notice,'2026-09-05'));assert.ok(pageHasDate(notice,'2026-09-06'));
 assert.ok(!pageHasDate(notice,'2027-09-05'),'the page names another year');
 assert.ok(!pageHasDate(notice,'2026-08-30'),'a day alone counts only as the end of a range');
 assert.ok(pageHasDate(notice,'2026-08-30',{rangeEnd:true}));
 assert.ok(pageHasDate('考核时间：2 018年 4 月 3 0 日前','2018-04-30'),'digits split by a word processor');
 assert.ok(pageHasDate('Registration: 5&ndash;6 March. Welcome to the 2027 meeting.'.replace('&ndash;','–'),'2027-03-06',{rangeEnd:true}));
 assert.ok(pageHasDate('Held March 5 to 6 in the 2027 season','2027-03-06',{rangeEnd:true}));
 assert.deepEqual(datesNotOnPages('year',{start:'2026-08-29',end:'2026-08-30'},[{text:notice}]),[]);
});
