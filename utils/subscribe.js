// 仅在明确的订阅按钮点击中申请。微信记住选择后也需要用户再次点击。
// 每次同意对应模板的一条消息，本地不推断剩余额度或送达情况。
// https://developers.weixin.qq.com/miniprogram/dev/api/open-api/subscribe-message/wx.requestSubscribeMessage.html

var STORAGE_KEY = 'wl_subscribe_checkin'
// 「弹过几次」与「上次弹的时间」，用来控制频率
var PROMPT_COUNT_KEY = 'wl_subscribe_prompt_count'
var PROMPT_LAST_KEY = 'wl_subscribe_prompt_last'
// 「别再来烦我」——用户明确拒绝过 N 次或点了「不再提示」
var PROMPT_MUTE_KEY = 'wl_subscribe_prompt_mute'

// 首页弹层最多主动出现几次。
//
// 为什么要有上限：微信把「反复弹订阅框」明确列为骚扰行为，
// 屡犯会被收回消息能力 —— 那等于把整个提醒功能砸了。
// 3 次是经验值：正常用户第 1 次就会决定，愿意等的人第 2、3 次也够了。
// 之后只剩课表页那个常驻按钮，用户想开自己点。
var MAX_PROMPT = 3
// 两次主动弹之间至少隔多久（毫秒）。一天最多烦一次。
var PROMPT_INTERVAL = 24 * 60 * 60 * 1000

// 读本地记录的授权状态：'accept' | 'reject' | ''
// 只用于决定「文案怎么说」，不作为「能不能发」的依据 ——
// 能不能发只有微信服务器知道（额度可能已经用掉了）。
function getLocalState() {
    try {
        return wx.getStorageSync(STORAGE_KEY) || ''
    } catch (e) {
        return ''
    }
}

function setLocalState(state) {
    try {
        wx.setStorageSync(STORAGE_KEY, state)
    } catch (e) { }
}

function _readNum(key) {
    var v = wx.getStorageSync(key)
    return typeof v === 'number' ? v : 0
}

// 首页该不该主动弹订阅引导。
//
// 四个条件全满足才弹：
//   ① 后台配了模板（没配弹了也是白弹）
//   ② 用户没点过「不再提示」
//   ③ 还没授权过（授权过就不用再劝了）
//   ④ 弹的次数 < MAX_PROMPT，且距上次 ≥ PROMPT_INTERVAL
//
// **不满足第 ③ 条时返回 false 很重要**：已授权还反复弹，用户会觉得
// 这小程序有病。额度耗尽时的补授权走课表页那个常驻按钮，
// 那是用户主动点，不构成骚扰。
function shouldPrompt() {
    try {
        if (wx.getStorageSync(PROMPT_MUTE_KEY)) return false
        if (getLocalState()) return false
        if (_readNum(PROMPT_COUNT_KEY) >= MAX_PROMPT) return false
        var last = _readNum(PROMPT_LAST_KEY)
        if (last && Date.now() - last < PROMPT_INTERVAL) return false
        return true
    } catch (e) {
        // 读存储失败就不弹 —— 宁可少弹一次，也不要因为异常反复弹
        return false
    }
}

// 记一次「弹过了」。**必须在真正弹给用户看的时候调**，
// 不能提前调 —— 否则弹层因为别的原因没显示出来，次数也白白扣掉了。
function markPrompted() {
    try {
        wx.setStorageSync(PROMPT_COUNT_KEY, _readNum(PROMPT_COUNT_KEY) + 1)
        wx.setStorageSync(PROMPT_LAST_KEY, Date.now())
    } catch (e) { }
}

// 用户点了「不再提示」。永久生效，只有清缓存才会恢复。
function mutePrompt() {
    try {
        wx.setStorageSync(PROMPT_MUTE_KEY, 1)
    } catch (e) { }
}

// 使用具名字段，不能按数组下标猜类型，后台可能只配了其中一个。
function templates(config) {
    if (!config || config.enabled === false || config.wechat_linked === false) return []
    var items = []
    function add(value, label) {
        var id = typeof value === 'string' ? value.trim() : ''
        if (id && !items.some(function (item) { return item.id === id })) {
            items.push({ id: id, label: label })
        }
    }
    add(config.template_id_before_class, '上课提醒')
    add(config.template_id, '签到通知')
    return items
}

var busy = false
function requestRemind(items) {
    if (busy) return Promise.resolve({ state: 'busy' })
    if (!items || !items.length) return Promise.resolve({ state: 'noconfig', msg: '暂时没有可订阅的提醒' })
    if (!wx.requestSubscribeMessage) return Promise.resolve({ state: 'unsupported', msg: '请升级微信后再订阅' })

    busy = true
    // Promise 构造函数同步执行。不要在这里等网络请求，否则微信会判定手势已失效。
    return new Promise(function (resolve) {
        function fail(err) {
            var code = Number(err && err.errCode)
            var messages = {
                20001: '提醒模板不可用，请联系老师',
                20002: '提醒模板类型不一致，请联系老师',
                20004: '请先在小程序设置中打开订阅消息',
                20005: '当前小程序暂时无法提供订阅消息'
            }
            resolve({ state: 'error', msg: messages[code] || '订阅未完成，请稍后再试' })
        }

        function success(res) {
            var accepted = [], unavailable = []
            var rejected = 0
            items.forEach(function (item) {
                var answer = res && res[item.id]
                if (answer === 'accept') accepted.push(item.label)
                else if (answer === 'reject') rejected += 1
                else unavailable.push(item.label)
            })
            if (accepted.length) {
                setLocalState('accept')
                var msg = '已订阅' + accepted.join('、') + (accepted.length > 1 ? '各 1 条' : ' 1 条')
                if (unavailable.length) msg += '。' + unavailable.join('、') + '暂不可用'
                resolve({ state: 'accept', accepted: accepted, msg: msg })
            } else if (rejected === items.length) {
                setLocalState('reject')
                resolve({ state: 'reject', msg: '本次未订阅，可稍后再试' })
            } else {
                resolve({ state: 'unavailable', msg: unavailable.join('、') + '暂不可用，请联系老师' })
            }
        }

        try {
            wx.requestSubscribeMessage({
                tmplIds: items.map(function (item) { return item.id }),
                success: success, fail: fail
            })
        } catch (err) {
            fail(err)
        }
    }).then(function (result) {
        busy = false
        return result
    })
}

module.exports = {
    templates: templates,
    requestRemind: requestRemind,
    shouldPrompt: shouldPrompt,
    markPrompted: markPrompted,
    mutePrompt: mutePrompt
}
