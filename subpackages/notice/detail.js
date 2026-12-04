// 公告详情
//
// 数据来源：GET /smart/notice/<id>/（匿名可读）
//
// 三个必须处理好的地方
// ====================
//
// 1. **正文要保留分段。** 后端存的是带空行的纯文本，直接塞进 <text>
//    会把换行折叠成空格，一整篇挤成一块。用 utils/text.js 的
//    toParagraphs（与课程详情页共用同一套规则）。
//
// 2. **已下线的公告仍然能打开。**
//    后端详情接口放行 status='offline'，是为了让家长从旧链接
//    （转发到群里的、聊天记录里的）点进来还能看到内容，
//    而不是一个「公告不存在」。这时要在顶部标一句「已下线」，
//    否则家长会以为这条还有效。
//
// 3. **404 要区分「没有」和「网络故障」。**
//    utils/request.js 里 HTTP 40x 的 err.type 是 'http' 不是 'business'，
//    只判 business 会让「公告不存在」被当成网络故障，
//    页面显示「检查一下网络，再试一次」+ 重试按钮 ——
//    家长重试一百次也还是 404。
import api from '../../config/settings'
import request from '../../utils/request'
import { track } from '../../utils/track'

var toParagraphs = require('../../utils/text').toParagraphs

Page({
    data: {
        // 四态：loading / ready / notfound / error
        state: 'loading',
        notice: null,
        paragraphs: [],
        isOffline: false
    },

    onLoad(options) {
        var id = options && options.id
        if (!id) {
            this.setData({ state: 'notfound' })
            return
        }
        this._id = id
        this.fetchDetail()
    },

    onShow() {
        track('page_view', { page_id: 'notice_detail' })
    },

    fetchDetail() {
        var that = this
        // 已有内容时不切骨架屏（下拉刷新场景）
        var hasRendered = this.data.state === 'ready'
        if (!hasRendered) {
            this.setData({ state: 'loading' })
        }

        return request({
            url: api.notices + this._id + '/',
            showLoading: false,
            showError: false
        })
            .then(function (res) {
                var notice = res && res.notice
                if (!notice) {
                    that.setData({ state: 'notfound', notice: null, paragraphs: [] })
                    return
                }
                that.setData({
                    state: 'ready',
                    notice: notice,
                    paragraphs: toParagraphs(notice.content),
                    isOffline: notice.status === 'offline'
                })
            })
            .catch(function (err) {
                // 后端对「不存在」「草稿」「还没到发布时间」「已删除」都返回 404。
                // 判断只看 err.code —— type 是 'http' 不是 'business'。
                if (err && err.code === 404) {
                    that.setData({ state: 'notfound', notice: null, paragraphs: [] })
                    return
                }
                console.log('[公告详情] 加载失败:', err && err.type, err && err.code)
                that.setData({ state: 'error', notice: null, paragraphs: [] })
            })
    },

    onRetry() {
        this.fetchDetail()
    },

    // 用 navigateBack 而不是 redirectTo：用户是从列表点进来的，
    // 返回应该回到他刚才那个位置。从分享卡片直接进来时没有上一页，
    // navigateBack 会失败，那时退回到列表页。
    goBack() {
        var pages = getCurrentPages()
        if (pages.length > 1) {
            wx.navigateBack()
            return
        }
        wx.redirectTo({ url: '/subpackages/notice/list' })
    },

    gotoList() {
        // 已经在列表页之上时用 back，避免页面栈里堆两份列表
        var pages = getCurrentPages()
        var prev = pages.length > 1 ? pages[pages.length - 2] : null
        if (prev && prev.route && prev.route.indexOf('notice/list') >= 0) {
            wx.navigateBack()
            return
        }
        wx.redirectTo({ url: '/subpackages/notice/list' })
    },

    // 路径带 id，朋友点进来能直接看到这条公告
    onShareAppMessage() {
        var n = this.data.notice
        if (!n) return { title: '未蓝科技 · 公告', path: '/subpackages/notice/list' }
        track('feedback_action', { type: 'share', page_id: 'notice_detail' })
        return {
            title: n.title,
            path: '/subpackages/notice/detail?id=' + n.id
        }
    }
})
