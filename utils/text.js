// 文本分段工具
//
// 为什么需要它
// ------------
// 后台在 textarea 里写的分段，到前端如果直接塞进 <text>，
// 所有换行会被折叠成空格，一整段挤成一块看不出层次。
//
// 不用 CSS 的 white-space: pre-line：小程序部分基础库版本对它的
// 支持不一致（有时整段不换行），实测下来分段渲染最稳。
//
// 规则
// ----
// - 连续多个换行算一个分段边界
// - 段落内的单个换行保留为一个空格
//
// 这样运营无论敲一个还是两个空行分段，效果都一样 ——
// 要求他「必须敲两个空行」是不现实的。
//
// **为什么放在 utils 而不是各页各写一份**：
// 课程详情和公告详情都要分段。复制两份之后，改了一处忘了另一处，
// 同一套文案在两个页面显示成不同的分段，排查起来要翻两遍代码。

function toParagraphs(text) {
    var raw = String(text || '')
    if (!raw.trim()) return []
    return raw
        .split(/\n\s*\n/)
        .map(function (block) {
            // 段内的单换行：去掉行首尾空白后接一个空格。
            // 中文正文里换行通常是排版需要，不是语义分隔，
            // 直接接空格比删掉更好读（英文单词之间需要空格）。
            return block.split('\n').map(function (line) {
                return line.trim()
            }).filter(Boolean).join(' ')
        })
        .filter(Boolean)
}

module.exports = {
    toParagraphs: toParagraphs
}
