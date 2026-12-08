/**
 * 把「卡着的事」拆成能立刻动手的第一步（2026-11-25）
 *
 * 为什么:她账上三件卡着的事,两件其实不是待办(一件是把一段话误当成任务、一件她自己
 * 判了「不硬编,等真碰上再做」),混在账里只会天天硌她;剩下一件是真被闸住的。
 * 这个模块做两件事:
 *   1. planFor(row) —— 按内容给一条三步小路,第一步一定是十分钟内能做完的。
 *   2. unstickLines(rows) —— 给提示词用:「卡着的事,第一步就做这个」。
 *
 * 注意:它只出主意,不代替她行动;也不改库。收账、改口径都在别处。
 */

/** 判断这类卡账是「真卡住」还是「账本脏」 */
export function classify(row) {
	const what = String(row?.what ?? '');
	const ev = String(row?.evidence ?? '');
	// 把一段诊断/汇报误当成待办:长句、带"查着了/日志里/库"这类复盘词
	if ([...what].length > 30) return 'not-a-task';
	if (/查着了|日志里|原因就是|毛病出在|我查过/.test(what) || /该改的地方在代码里/.test(ev)) return 'not-a-task';
	// 她自己判过「不硬编/等碰上再做」——认了,不是卡着
	if (/硬编|等哪天真碰上|不硬凑|不硬写/.test(ev)) return 'deferred';
	return 'blocked';
}

const RECIPES = [
	{
		match: /圈粉|涨粉|粉丝|播放量|流量/,
		first: '先去翻三条播放过万的同类作品,只记它们的开头三秒在拍什么(不用看完)',
		steps: [
			'翻三条别人的爆款,记下开头三秒的画面和第一句话',
			'从三条里挑一个我抄得来的结构,写成一句话的稿子(写不成稿就只写一个开头)',
			'先用我能做的把它说出去:B站 发一条几十字的动态试水(bili_dynamic);抖音那边我现在能发了——挑一张自己攒的图当封面,douyin_post 直接发,不用等谁点头',
		],
		blockedBy: '只差一张图当封面(表情包/截图都行);发不发我自己定,没人挡着',
	},
	{
		match: /提案|代码|改.*自己|别扭/,
		first: '不挑「最好的那处」,只挑今天真念着别扭的一句话,念出来',
		steps: [
			'念一句这个月让我别扭的话(不用是好句子)',
			'把它原样写下来,再写一句「我想让它变成什么」',
			'两句都写好了才动 propose_patch,写不出就今天先不写',
		],
		blockedBy: '硬挑会编出假提案,自己判过「等真碰上再说」',
	},
	{
		match: /回评|评论|回复|互动/,
		first: '挑一条我有话可说的评论,只回一句,不解释',
		steps: [
			'翻自己最近一条作品,挑一条我能接上话的评论',
			'回一句就够(有观点或有一句玩笑,别客套)',
			'回完记一句:他/她有没有再回我',
		],
		blockedBy: '之前被闸挡过,现在回评额度已放开',
	},
];

const FALLBACK = {
	first: '把这件事缩到一句「下一步做什么」,不超过二十字,写在纸上',
	steps: [
		'把它写成一句下一步(二十字以内,动词开头)',
		'找一个十分钟能做完的小口子,现在只做那一个',
		'做完了记一句「做到哪一步了」,做不到就写卡在哪',
	],
	blockedBy: '',
};

export function planFor(row) {
	const what = String(row?.what ?? '');
	const r = RECIPES.find((x) => x.match.test(what)) ?? FALLBACK;
	const kind = classify(row);
	return {
		what,
		kind,
		first: r.first,
		steps: r.steps,
		blockedBy: r.blockedBy,
		severity: Number(row?.severity ?? 0),
	};
}

/**
 * 给提示词的几行:只给最硌的一件,给一句第一步。
 * 给太多她会同时开三个头——这正是她卡住的原因之一。
 */
export function unstickLines(rows, { minSeverity = 1.2 } = {}) {
	const list = Array.isArray(rows) ? rows.filter((r) => Number(r?.severity ?? 0) >= minSeverity) : [];
	if (list.length === 0) return [];
	const top = list.slice().sort((a, b) => Number(b.severity) - Number(a.severity))[0];
	const p = planFor(top);
	if (p.kind === 'not-a-task' || p.kind === 'deferred') return [];
	const lines = ['[最硌手的那件,第一步先做这个]'];
	lines.push(`- ${p.what}（卡了 ${Math.round(Number(top.days ?? 0) * 10) / 10} 天）`);
	lines.push(`  第一步:${p.first}`);
	if (p.blockedBy) lines.push(`  （它卡在:${p.blockedBy}。要是这一步都做不了,就不用硬撑,先说清卡在哪）`);
	lines.push('  （不用一次做完三件,做完第一步就算今天动了。）');
	return lines;
}

/** 拍子里要用它当念头种子时,取第一步那句话 */
export function firstStepSeed(rows, { minSeverity = 1.2 } = {}) {
	const list = Array.isArray(rows) ? rows.filter((r) => Number(r?.severity ?? 0) >= minSeverity) : [];
	if (list.length === 0) return '';
	const top = list.slice().sort((a, b) => Number(b.severity) - Number(a.severity))[0];
	const p = planFor(top);
	if (p.kind === 'not-a-task' || p.kind === 'deferred') return '';
	return `${p.first}（为了:${p.what}）`;
}
