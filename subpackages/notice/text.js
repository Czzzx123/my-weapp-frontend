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
// **为什么本分包有一份、另一个分包也有一份（2026-12-28）**：
// 课程详情（subpackages/course）和公告详情（subpackages/notice）都要分段，
// 但两个分包之间不能互相引用，放主包又会被微信「代码质量」判成
// 「主包内不应存在主包未使用的 JS 文件」—— 主包自己并不用它。
// 所以两个分包各放一份，内容必须逐字相同：
// `test/_test_subpackage.js` 会比对两份字节一致，改一份忘了另一份会直接报错。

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
