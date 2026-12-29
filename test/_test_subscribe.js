// node --test test/_test_subscribe.js。所有微信回调及服务端请求使用桩，不发送消息。
const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const subscribe = require('../utils/subscribe')
const root = path.join(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const config = { enabled: true, wechat_linked: true, template_id: 'arrival', template_id_before_class: 'before' }
const items = subscribe.templates(config)
const flush = () => new Promise(resolve => setImmediate(resolve))
let calls, answer
beforeEach(() => {
    calls = []
    const storage = new Map()
    global.wx = {
        getStorageSync: key => storage.get(key),
        setStorageSync: (key, value) => storage.set(key, value),
        requestSubscribeMessage: opts => { calls.push(opts.tmplIds); answer = opts }
    }
})

test('只有已配置的提醒可展示，未关联微信时隐藏', () => {
    for (const cfg of [null, {}, { ...config, enabled: false }, { ...config, wechat_linked: false }]) {
        assert.deepEqual(subscribe.templates(cfg), [])
    }
    assert.deepEqual(subscribe.templates({ template_id: 'arrival' }), [{ id: 'arrival', label: '签到通知' }])
    assert.deepEqual(subscribe.templates({ template_id_before_class: 'before' }), [{ id: 'before', label: '上课提醒' }])
    assert.equal(subscribe.templates({ template_id: 'x', template_id_before_class: 'x' }).length, 1)
})

test('点击同步申请，连点只申请一次，再次主动订阅会重新调用', async () => {
    const first = subscribe.requestRemind(items)
    assert.deepEqual(calls, [['before', 'arrival']])
    assert.equal((await subscribe.requestRemind(items)).state, 'busy')
    answer.success({ before: 'accept', arrival: 'accept' })
    assert.match((await first).msg, /各 1 条/)
    assert.equal(subscribe.shouldPrompt(), false)
    const next = subscribe.requestRemind(items)
    answer.success({ before: 'reject', arrival: 'accept' })
    assert.equal((await next).msg, '已订阅签到通知 1 条')
    assert.equal(calls.length, 2)
})

test('拒绝不追问，仍可从课表主动申请', async () => {
    const first = subscribe.requestRemind(items)
    answer.success({ before: 'reject', arrival: 'reject' })
    assert.equal((await first).state, 'reject')
    assert.equal(subscribe.shouldPrompt(), false)
    const next = subscribe.requestRemind(items)
    answer.success({ before: 'accept', arrival: 'ban' })
    assert.match((await next).msg, /上课提醒 1 条。签到通知暂不可用/)
})

test('失效、过滤、微信关闭、网络错误不误报订阅成功', async () => {
    const first = subscribe.requestRemind(items)
    answer.success({ before: 'ban', arrival: 'filter' })
    assert.equal((await first).state, 'unavailable')
    for (const code of [20001, 20002, 20004, 20005, 10002]) {
        const next = subscribe.requestRemind(items)
        answer.fail({ errCode: code })
        assert.equal((await next).state, 'error')
    }
    wx.requestSubscribeMessage = () => { throw Error('not ready') }
    assert.equal((await subscribe.requestRemind(items)).state, 'error')
    delete wx.requestSubscribeMessage
    assert.equal((await subscribe.requestRemind(items)).state, 'unsupported')
    assert.equal((await subscribe.requestRemind([])).state, 'noconfig')
})

const teach = 'subpackages/teach/'
function load(file, request, user = null) {
    let definition
    const register = value => { definition = value }
    vm.runInNewContext(read(file).replace(/^import .*$/gm, ''), {
        Component: register, Page: register, wx, subscribe, api: {}, request, track() {},
        getApp: () => ({ globalData: { userInfo: user } })
    })
    return { ...definition, ...definition.methods, ...definition.lifetimes, setData(patch) { Object.assign(this.data, patch) } }
}

test('课表、课时、记录、请假成功页都注册了同一个订阅组件', () => {
    for (const name of ['schedule','records','hours','leave']) {
        const base = teach + name + '/' + name
        assert.equal(JSON.parse(read(base + '.json')).usingComponents['reminder-bar'], '../reminder/reminder')
        assert.ok(read(base + '.wxml').includes('<reminder-bar source="' + name + '"'))
    }
})

test('组件预取不弹窗，只有点按钮才申请，拒绝后仍可重试', async () => {
    const bar = load(teach + 'reminder/reminder.js', async () => config)
    bar.attached()
    await flush()
    assert.equal(bar.data.title, '上课提醒、签到通知')
    assert.equal(calls.length, 0)
    bar.onSubscribe()
    bar.onSubscribe()
    assert.equal(calls.length, 1)
    answer.success({ arrival: 'reject', before: 'reject' })
    await flush()
    assert.equal(bar.data.busy, false)
    assert.equal(bar.data.accepted, false)
    bar.onSubscribe()
    answer.success({ before: 'accept', arrival: 'reject' })
    await flush()
    assert.equal(bar.data.result, '已订阅上课提醒 1 条')
})

test('成功请假不申请订阅，重复点击不重提请假', async () => {
    let submissions = 0
    const page = load(teach + 'leave/leave.js', async () => { submissions++ })
    page.setData({ sessionId: 1, lessonDate: '2027-01-09', studentId: 3 })
    page.onSubmit()
    await flush()
    assert.equal(page.data.done, true)
    page.onSubmit()
    assert.equal(submissions, 1)
    assert.equal(calls.length, 0)
})

test('首页只提示已关联的家长，单模板点击只订阅这一种', async () => {
    const single = { ...config, template_id: '' }
    const index = 'pages/index/index.js'
    const guest = load(index, async () => single)
    guest.initSubscribe()
    await flush()
    assert.equal(guest.data.subscribeVisible, false)
    const home = load(index, async () => single, { childCount: 1 })
    home.initSubscribe()
    await flush()
    assert.equal(home.data.subscribeVisible, true)
    assert.equal(calls.length, 0)
    let toast
    wx.showToast = opts => { toast = opts.title }
    home.onSubscribeAccept()
    assert.deepEqual(calls, [['before']])
    answer.success({ before: 'accept' })
    await flush()
    assert.equal(toast, '已订阅上课提醒 1 条')
    assert.equal(home.data.subscribeVisible, false)
})

test('登录后切回首页仍会重新检查订阅提醒（onShow 触发）', async () => {
    let requested = 0
    const home = load('pages/index/index.js', async () => {
        requested += 1
        return config
    }, { childCount: 1 })
    home.onShow()
    await flush()
    assert.equal(requested, 1)
    assert.equal(home.data.subscribeVisible, true)
    assert.equal(home.data.reminders.length, 2)
})

test('总是同意后点击请假提交只静默续订已同意的模板；未总是同意不自动调用', async () => {
    // 没有 always-accept 设置时不自动申请
    wx.getSetting = opts => opts.success({ subscriptionsSetting: { mainSwitch: true, itemSettings: {} } })
    subscribe.setConfig(config)
    await flush()
    assert.equal(subscribe.silentRenew(), false)
    assert.equal(calls.length, 0)

    // 用户只把签到通知设为「总是保持以上选择」，只静默续订这一个模板
    wx.getSetting = opts => opts.success({
        subscriptionsSetting: { mainSwitch: true, itemSettings: { arrival: 'accept', before: 'reject' } }
    })
    subscribe.setConfig(config)
    await flush()
    let submissions = 0
    const page = load(teach + 'leave/leave.js', async () => { submissions += 1 })
    page.setData({ sessionId: 1, lessonDate: '2027-01-09', studentId: 3 })
    page.onSubmit()
    assert.deepEqual(calls, [['arrival']])
    assert.equal(submissions, 1)
    answer.success({ arrival: 'accept' })
    answer.complete()
    await flush()

    // 关键点击入口均接线；避免以后只改一处
    for (const f of ['pages/activity/activity.js', teach + 'schedule/schedule.js', teach + 'leave/leave.js',
        teach + 'hours/hours.js', teach + 'records/records.js']) {
        assert.ok(read(f).includes('subscribe.silentRenew()'), f)
    }
    // 清理模块缓存，避免影响其它测试
    subscribe.setConfig({ enabled: false })
    await flush()
})
