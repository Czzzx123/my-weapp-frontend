// node --test test/_test_public_requests.js
const { test } = require('node:test')
const assert = require('node:assert/strict')
const api = require('../config/settings')
const request = require('../utils/request')

test('公开内容不发送旧登录凭据，其他请求仍保留身份', async t => {
    const oldWx = global.wx
    t.after(() => {
        if (oldWx === undefined) delete global.wx
        else global.wx = oldWx
    })
    let headers
    global.wx = {
        getStorageSync: key => key === 'token' ? 'old-test-session' : '',
        request(options) {
            headers = options.header
            options.success({ statusCode: 200, data: { code: 100 } })
        }
    }

    for (const url of [api.banner, api.learning, api.learning + '?before=5',
        api.courses, api.courses + '12/', api.notices, api.notices + '3/']) {
        await request({ url, showLoading: false })
        assert.equal('token' in headers, false, url)
    }
    for (const url of [api.profile, api.hours, api.schedule, api.notify_config,
        api.courses + 'private/', api.notices + '3/edit/']) {
        await request({ url, showLoading: false })
        assert.equal(headers.token, 'old-test-session', url)
    }
    await request({ url: api.courses, method: 'POST', showLoading: false })
    assert.equal(headers.token, 'old-test-session')
})
