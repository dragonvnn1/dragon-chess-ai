import test from 'node:test';
import assert from 'node:assert/strict';
import {describeResult} from '../game-result.js';

test('each player sees their own result and the correct cause',()=>{
  assert.equal(describeResult('1-0','checkmate','w').title,'Bạn thắng!');
  assert.equal(describeResult('1-0','checkmate','b').detail,'Đối thủ chiếu hết.');
  assert.equal(describeResult('0-1','timeout','w').detail,'Bạn hết giờ.');
  assert.equal(describeResult('0-1','resigned','b').detail,'Đối thủ đầu hàng.');
  assert.equal(describeResult('1/2-1/2','agreement','w').kind,'draw');
  assert.equal(describeResult(null,'voided','b').kind,'neutral');
});
