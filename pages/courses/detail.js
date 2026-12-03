// 课程详情
//
// 数据来源：GET /smart/courses/<id>/（匿名可读）
//
// 三个必须处理好的地方
// ====================
//
// 1. **大纲内容要保留换行。**
//    后台在 textarea 里写的分段，到前端如果直接塞进 <text>，
//    所有换行会被折叠成空格，一整段挤成一块看不出层次。
//    处理方式是把 \n 换成真正的段落数组，在 WXML 里逐段渲染。
//    不用 CSS 的 white-space: pre-line —— 小程序部分基础库版本对它的
//    支持不一致（有时整段不换行），实测下来分段渲染最稳。
//
// 2. **已下架的课仍然能打开。**
//    后端详情接口放行 status='offline'，是为了让家长从旧链接
//    （转发到群里的、聊天记录里的）点进来还能看到内容，
//    而不是一个「课程不存在」。这时要在顶部标一句「已下架」，
//    否则家长会以为还能报名。
//
// 3. **底部不放按钮。**
//    按 2026-12-01 的决定，详情页底部留安全间距、不放任何按钮 ——
//    不留点了没反应的东西。将来要加「预约试听」时，在这里加一块即可。
import api from '../../config/settings'
import request from '../../utils/request'
import { track } from '../../utils/track'

var COVER_TONES = ['tone-blue', 'tone-mint', 'tone-purple', 'tone-amber']

// 与 courses.js 的 toneOf 同一套规则（FNV-1a 按名字哈希，不按 id）。
// 理由见那边注释：按 id 取模时现有 6 门课只用到 3 种颜色且有两对撞色；
// 用 djb2 按名字哈希也只得 3 种。
// 详情页必须和列表页算出同一个颜色，否则点进来封面会变一个色，
// 看起来像「点错了」。
function hashOf(text) {
    var s = String(text || '')
    var h = 2166136261
    for (var i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i)
        h = Math.imul(h, 16777619) >>> 0
    }
    return h >>> 0
}

function toneOf(name) {
    var s = String(name || '').trim()
    // 空名字直接给第一色，理由见 courses.js 同函数
    if (!s) return COVER_TONES[0]
    return COVER_TONES[hashOf(s) % COVER_TONES.length]
}

function initialOf(name) {
    var s = String(name || '').trim()
    if (!s) return '?'
    return s.slice(0, 1)
}

// 把一段带空行的文本切成段落
//
// 规则：连续多个换行算一个分段边界，段落内的单个换行保留为空格。
// 这样运营无论敲一个还是两个空行分段，效果都一样 ——
// 要求他「必须敲两个空行」是不现实的。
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

Page({
    data: {
        // 五态：loading / ready / notfound / error
        //
        // notfound 单独一个状态，因为它和「网络失败」的文案、
        // 用户该做的事完全不同：一个是「这门课没了，回去看看别的」，
        // 一个是「网络不好，重试」。
        state: 'loading',
        course: null,
        paragraphs: [],

        // 顶部提示：仅当课程已下架
        isOffline: false
    },

    onLoad(options) {
        // 从列表页跳过来带 id；从分享卡片进来也带 id。
        // 没有 id 说明链接被改坏了，直接当「不存在」处理，
        // 不发一个 /courses/undefined/ 的请求。
        var id = options && options.id
        if (!id) {
            this.setData({ state: 'notfound' })
            return
        }
        this._id = id
        this.fetchDetail()
    },

    onShow() {
        track('page_view', { page_id: 'course_detail' })
    },

    onPullDownRefresh() {
        if (!this._id) {
            wx.stopPullDownRefresh()
            return
        }
        this.fetchDetail().then(function () {
            wx.stopPullDownRefresh()
        })
    },

    fetchDetail() {
        var that = this
        var hasRendered = this.data.state === 'ready'
        if (!hasRendered) {
            this.setData({ state: 'loading' })
        }

        return request({
            url: api.courses + this._id + '/',
            showLoading: false,
            showError: false
        })
            .then(function (res) {
                var course = res && res.course
                if (!course) {
                    // 接口通了但没有 course 字段：契约异常，按找不到处理，
                    // 不要显示一个空壳页面
                    that.setData({ state: 'notfound', course: null, paragraphs: [] })
                    return
                }
                course.tone = toneOf(course.name)
                course.initial = initialOf(course.name)
                that.setData({
                    state: 'ready',
                    course: course,
                    paragraphs: toParagraphs(course.intro),
                    isOffline: course.status === 'offline'
                })
            })
            .catch(function (err) {
                // 后端对「不存在」和「草稿」都返回 HTTP 404 + {code:404}，
                // 文案统一是「课程不存在或已下架」。
                //
                // **判断条件不能只写 type === 'business'。**
                // utils/request.js 里 HTTP 状态码非 200 时走的是
                // buildError('http', ...) 而不是 'business'，
                // 所以 404 的 type 是 'http'、code 才是 404。
                // 只判 business 会让「课程不存在」被当成网络故障，
                // 页面显示「检查一下网络，再试一次」并给一个重试按钮 ——
                // 家长重试一百次也还是 404。
                //
                // 这里两种 type 都认，只认 code。
                if (err && err.code === 404) {
                    that.setData({ state: 'notfound', course: null, paragraphs: [] })
                    return
                }
                console.log('[课程详情] 加载失败:', err && err.type, err && err.code)
                that.setData({ state: 'error', course: null, paragraphs: [] })
            })
    },

    onRetry() {
        this.fetchDetail()
    },

    // 返回列表
    //
    // 用 navigateBack 而不是 switchTab/redirectTo：用户是从列表点进来的，
    // 返回应该回到他刚才那个位置（列表的滚动位置由小程序自己保留）。
    // 从分享卡片直接进来的情况下没有上一页，navigateBack 会失败，
    // 那时退回到列表页。
    goBack() {
        var pages = getCurrentPages()
        if (pages.length > 1) {
            wx.navigateBack()
            return
        }
        wx.redirectTo({ url: '/pages/courses/courses' })
    },

    // 分享给朋友
    //
    // 路径带 id，朋友点进来能直接看到这门课 —— 这才是分享的意义。
    // 不带 id 会让对方停在「课程不存在」。
    onShareAppMessage() {
        var c = this.data.course
        if (!c) {
            return { title: '未蓝科技 · 课程', path: '/pages/courses/courses' }
        }
        track('feedback_action', { type: 'share', page_id: 'course_detail' })
        return {
            title: c.summary ? (c.name + ' · ' + c.summary) : c.name,
            path: '/pages/courses/detail?id=' + c.id
        }
    }
})
