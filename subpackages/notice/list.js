// 公告列表
//
// 数据来源：GET /smart/notice/（匿名可读）
//
// 为什么公开
// ----------
// 公告是机构对外的通知（放假、活动、招生），和课程介绍同一性质。
// 来访咨询的人也应该能看，所以这一页**没有登录门槛**，
// 不要照抄课表/课时页那套 `logged` 判断。
//
// 为什么不做分页
// --------------
// 公告一年几十条量级，一次给完最简单。真多到需要分页时，
// 后端加 `?page_size=` 即可，这个页面的请求方式不用改。
//
// 和后端一致的四态口径（loading / ready / empty / error），
// 与课程列表页保持同一套写法，不重复解释。
import api from '../../config/settings'
import request from '../../utils/request'
import { track } from '../../utils/track'

Page({
    data: {
        state: 'loading',
        notices: []
    },

    onLoad() {
        this.fetchNotices()
    },

    onShow() {
        track('page_view', { page_id: 'notice_list' })
    },

    onPullDownRefresh() {
        this.fetchNotices().then(function () {
            wx.stopPullDownRefresh()
        })
    },

    // 下拉刷新不闪骨架屏：已经出过结果（含空结果）就保持原样。
    // 判断用「是否已渲染过结果」，不用 length —— empty 也是有效结果。
    fetchNotices() {
        var that = this
        var hasRendered = this.data.state === 'ready' || this.data.state === 'empty'
        if (!hasRendered) {
            this.setData({ state: 'loading' })
        }

        return request({
            url: api.notices,
            showLoading: false,
            showError: false
        })
            .then(function (res) {
                var list = (res && res.notices) || []
                if (!list.length) {
                    // 接口通了但没有公告：不是错误，是「还没发过」。
                    // 不要降级成假数据 —— 那会让运营误以为已经配好了。
                    that.setData({ state: 'empty', notices: [] })
                    return
                }
                that.setData({ state: 'ready', notices: list })
            })
            .catch(function (err) {
                console.log('[公告] 加载失败:', err && err.type, err && err.code)
                // 失败时清空旧数据。否则「上次成功 6 条 → 这次失败」会变成
                // 上面写「加载失败」下面列着 6 条，一屏之内自相矛盾。
                that.setData({ state: 'error', notices: [] })
            })
    },

    onRetry() {
        this.fetchNotices()
    },

    gotoDetail(e) {
        var id = e.currentTarget.dataset.id
        if (!id) return
        track('feedback_action', { type: 'notice_open', page_id: 'notice_list' })
        wx.navigateTo({ url: '/subpackages/notice/detail?id=' + id })
    }
})
