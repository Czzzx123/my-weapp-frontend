// node --test test/_test_cloudbase.js。执行真实启动逻辑，不访问云端。
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const settings = require('../config/settings')
const source = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8')

function launch(version, cloud, cloudEnv = settings.cloudEnv) {
    let app
    const warnings = []
    const user = { id: 123 }
    vm.runInNewContext(source, {
        App: obj => { app = obj },
        require: name => {
            assert.equal(name, './config/settings')
            return { cloudEnv }
        },
        wx: {
            cloud,
            getAccountInfoSync: () => ({ miniProgram: { envVersion: version } }),
            getStorageSync: key => key === 'userInfo' ? user : null
        },
        console: { warn: msg => warnings.push(msg) }
    })
    app.onLaunch()
    assert.equal(app.globalData.userInfo, user)
    assert.equal(app.globalData.privacy.needAuthorization, false)
    return warnings
}

test('开发版和体验版启动时各初始化一次，关闭用户跟踪', () => {
    assert.ok(settings.cloudEnv)
    for (const version of ['develop', 'trial']) {
        const calls = []
        const warnings = launch(version, { init: opts => calls.push({ ...opts }) })
        assert.deepEqual(calls, [{ env: settings.cloudEnv, traceUser: false }])
        assert.equal(warnings.length, 0)
    }
})

test('正式版与空配置都不会连接测试环境', () => {
    let calls = 0
    const cloud = { init: () => { calls++ } }
    launch('release', cloud)
    launch('develop', cloud, '')
    assert.equal(calls, 0)
})

test('缺少云能力或初始化抛错时仍能恢复登录态并检查隐私设置', () => {
    assert.equal(launch('develop', undefined).length, 0)
    const warnings = launch('develop', { init() { throw Error('offline') } })
    assert.equal(warnings.length, 1)
})
