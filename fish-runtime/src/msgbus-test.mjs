// 全局消息总线与防串台回归测试（node src/msgbus-test.mjs）
import assert from 'node:assert/strict';
import { cleanCqText, sessionKeyOf, makeEnvelope } from './msgbus.mjs';
import { slotOfChannel, appendTurn, recentTurnsFor } from './context.mjs';
import { loadConfig, masterUin } from './config.mjs';

const mu = masterUin(loadConfig()) || '2045694282';

// 1. 严格分槽隔离：主人私聊/面板 -> master；好友私聊 -> private:<uin>；群聊 -> group:<gid>；后台动作 -> self
assert.equal(slotOfChannel(`private:${mu}`), 'master');
assert.equal(slotOfChannel('panel'), 'master');
assert.equal(slotOfChannel('private:999888777'), 'private:999888777');
assert.equal(slotOfChannel('group:123456'), 'group:123456');
assert.equal(slotOfChannel('douyin:userA'), 'douyin:userA');
assert.equal(slotOfChannel('self:think'), 'self');
assert.equal(slotOfChannel('standalone:test'), 'test');

// 2. 裸 CQ 码清洗：绝不把截断或原始 CQ 参数写入上下文
const cleaned = cleanCqText('看看这个 [CQ:image,file=8BECDC526A98E53113BE16832E323677.jpg,sub_type=0] 还有 [CQ:face,id=178]');
assert.equal(cleaned, '看看这个 [图片] 还有 [表情]');

// 3. 隔离写入验证：好友私聊、群聊、后台 self 绝不污染主人 master 槽
const ctx = { summary: '', turns: [] };
appendTurn(ctx, { role: 'him', text: '主人说的话', channelId: `private:${mu}`, persist: false });
appendTurn(ctx, { role: 'him', text: '好友私聊的话', channelId: 'private:999888777', persist: false });
appendTurn(ctx, { role: 'him', text: '群友聊的话', channelId: 'group:123456', persist: false });
appendTurn(ctx, { role: 'me', text: '后台自主拍子思考', channelId: 'self:think', persist: false });
appendTurn(ctx, { role: 'him', text: '测试的话', channelId: 'standalone:test', persist: false });

const masterHist = recentTurnsFor(ctx, { channelId: `private:${mu}` });
assert.equal(masterHist.length, 1);
assert.equal(masterHist[0].text, '主人说的话');

const friendHist = recentTurnsFor(ctx, { channelId: 'private:999888777' });
assert.equal(friendHist.length, 1);
assert.equal(friendHist[0].text, '好友私聊的话');

// 4. 标准信封构造验证
const env = makeEnvelope({ platform: 'qq', chatType: 'private', peerId: '999888777', msgId: 'm1', text: '你好[CQ:record,file=a.amr]' });
assert.equal(env.sessionKey, 'private:999888777');
assert.equal(env.text, '你好[语音]');

console.log('MSGBUS_REGRESSION_ALL_PASSED (4/4)');
