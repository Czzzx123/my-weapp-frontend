// 学习服务页
//
// 2026-11-27 改版：从「8 格图标网格」改成「信息优先」。
//
// 为什么改：
//   ① 原来 8 格里有 4 格是建设中（作业 / 成绩单 / 电子相册 / 积分商城），
//      而图标网格的设计前提是「每一项同等重要、同等可用」。一半点不进去，
//      形式就和内容对不上 —— 这才是「不好看」的实质，不是配色问题。
//   ② 建设中与可用的差别只有一个 14rpx 小圆点 + 0.9 的不透明度，
//      家长分辨不出来，只能逐个点开试。
//   ③ 用户明确「未上线的功能可以不显示在界面上」，于是不渲染它们。
//
// 现在的结构：顶部一张英雄卡回答「孩子下次什么时候上课、这个班还剩几节课」——
// 这是家长打开这一页最想知道的事；下面 4 个入口是次要动作。
//
// **后端没有新增接口**：schedule + hours 都是现成的。
import api from '../../config/settings'
import request from '../../utils/request'
import subscribe from '../../utils/subscribe'
import { track } from '../../utils/track'

var WEEK = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

// 服务菜单：**纯前端配置，不走接口**。
//
// 为什么撤掉了原来的 /smart/menu/ 请求：
//   ① 后端从来没有这个接口，每次进页面都是 404 → 走 catch → 弹
//      「当前展示离线数据」toast。一个每次必然出现的提示等于噪音。
//   ② 菜单里 icon 是 TDesign 组件名、color/bg 是十六进制色值，
//      这些是前端的呈现细节，让后端存反而是错的分层。
//   ③ 菜单项要跟着前端页面一起上下线，写在接口里会多出一次版本对齐。
//
// 真要动态化，正确做法是后端只下发「哪些功能已开放」的开关，
// 图标与配色仍留在前端按 id 映射。
//
// **只放真的有 path 的项。** 2026-11-27 之前这里还有作业 / 成绩单 /
// 电子相册 / 积分商城四项，path 都是空串，点进去只弹「敬请期待」。
// 它们的 id（4/6/7/8）刻意不复用 —— 将来真做出来时按原 id 加回来，
// 埋点数据能接得上历史。
//
// 字段约定：id-唯一标识, name-菜单名, icon-TDesign图标名, color-图标颜色,
//          bg-图标底色, path-跳转页面, desc-副标题, badge-红点数字
var MENU_LIST = [
    {
        id: 1, name: '全部课表', desc: '每周固定安排',
        icon: 'calendar', color: '#2F6BED', bg: '#EAF1FF',
        path: '/subpackages/teach/schedule/schedule?from=menu', badge: 0
    },
    {
        id: 2, name: '上课记录', desc: '签到与消课',
        icon: 'history', color: '#2BB673', bg: '#E8F8F1',
        path: '/subpackages/teach/records/records?from=menu', badge: 0
    },
    {
        // 指向记录页而不是请假表单：从菜单进来时没有「哪一节课」这个前提，
        // 直接开一个空表单，家长填完必然提交失败。记录页里有「去课表请假」的入口。
        id: 3, name: '请假', desc: '提交与进度',
        icon: 'time', color: '#2BB673', bg: '#E8F8F1',
        path: '/subpackages/teach/leave/records?from=menu', badge: 0
    },
    {
        id: 5, name: '课时明细', desc: '剩余与流水',
        icon: 'chart-bar', color: '#FF9A4D', bg: '#FFF3E8',
        path: '/subpackages/teach/hours/hours?from=menu', badge: 0
    }
]

// 'HH:MM' → 分钟数，用于判断「今天这节课是不是已经上完了」
function minutesOf(t) {
    var parts = String(t || '0:0').split(':')
    return (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0)
}

// 「这个时段还有几天才上」。
//
// 后端只存 weekday（周三）不存日期 —— 排课每周重复，存具体日期就要
// 为每周批量生成记录，还得有定时任务去滚。展示时再落到某一天，
// 信息量是一样的。这一段是课表页 nextDateOf() 的复用，**唯一区别是多看一步时间**。
//
// **今天这个时段已经下课了就必须顺延一整周。**
// 只按 weekday 算 diff 的话：今天周四 19:00 打开，课是 16:00-18:00，
// diff 算出来 0，卡片会写「今天 16:00-18:00」—— 家长一看「今天还有课」
// 就往机构跑，而课早就上完了。这个错比不显示更糟。
//
// 用 end_time 而不是 start_time 做判断：16:30 时课正在进行中，
// 显示「今天」是对的（页面会标「进行中」），不该这时候就跳到下周四。
function diffOf(weekday, endTime, now) {
    var today = now.getDay() === 0 ? 7 : now.getDay()
    var diff = weekday - today
    if (diff < 0) diff += 7
    if (diff === 0) {
        var nowMin = now.getHours() * 60 + now.getMinutes()
        if (nowMin >= minutesOf(endTime)) diff = 7
    }
    return diff
}

// 「今天 / 明天 / 后天 / 本周三 / 下周三」
//
// 前三项单独说，因为家长最常问的就是这两天。
// 同一周内（周一为一周之始）说「本周X」，跨周说「下周X」。
// diff 最大 7（今天已过顺延），today + 7 必然 > 7，会归到「下周」，正确。
function dayLabel(diff, weekday, today) {
    if (diff === 0) return '今天'
    if (diff === 1) return '明天'
    if (diff === 2) return '后天'
    return (today + diff <= 7 ? '本周' : '下周') + WEEK[weekday].slice(1)
}

// 从课表里挑出「最近要上的那一节」。
//
// 三条规则，每条都对应一个真实会错的地方：
//
//   ① **跳过 status='suspended'（停课）的时段。**
//      课表页会把停课时段灰显出来，因为那页要交代「课表全貌」。
//      但「下一节课」不能把停课算进去 —— 显示「明天上课」而实际停课，
//      家长白跑一趟，比不显示更糟。
//
//   ② **多个孩子时报最近的那一节，不按孩子分块。**
//      英雄卡只能放一节。二孩家庭两个孩子都有课，就选时间更近的那节，
//      卡片上标出是哪个孩子（见 needStudentName）。
//
//   ③ **同一班多个时段、或兄弟姐妹报同一个班，要合并去重。**
//      后端按「报名 × 时段」展开，同一节课会出现两遍（两个孩子的名字）。
//      不合并的话卡片上同一个时间会出现两条一模一样的记录。
function pickNextLesson(list, now) {
    var today = now.getDay() === 0 ? 7 : now.getDay()
    var best = null

    ;(list || []).forEach(function (raw) {
        if (raw.status === 'suspended') return

        var diff = diffOf(raw.weekday, raw.end_time, now)
        var startMin = minutesOf(raw.start_time)

        if (!best) {
            best = { raw: raw, diff: diff, startMin: startMin, siblingNames: [] }
            return
        }

        if (diff < best.diff || (diff === best.diff && startMin < best.startMin)) {
            best = { raw: raw, diff: diff, startMin: startMin, siblingNames: [] }
            return
        }

        // 同一时段（session_id 相同）且同一个「还有几天」——
        // 说明是兄弟姐妹报在同一个班，把名字收集起来
        if (diff === best.diff &&
            raw.session_id === best.raw.session_id &&
            best.siblingNames.indexOf(raw.student_name) < 0) {
            best.siblingNames.push(raw.student_name)
        }
    })

    if (!best) return null

    var raw = best.raw
    var isToday = best.diff === 0
    var nowMin = now.getHours() * 60 + now.getMinutes()

    return {
        session_id: raw.session_id,
        student_id: raw.student_id,
        class_id: raw.class_id,
        student_name: raw.student_name || '',
        // 二孩同名同班时把名字拼起来，如「小明、小红」
        students_label: [raw.student_name].concat(best.siblingNames)
            .filter(Boolean).join('、'),
        class_name: raw.class_name || '',
        course_name: raw.course_name || '',
        teacher: raw.substitute_teacher || raw.teacher || '',
        is_substitute: !!(raw.substitute_teacher),
        room: raw.room || '',
        weekday_label: raw.weekday_label || WEEK[raw.weekday] || '',
        start_time: raw.start_time || '',
        end_time: raw.end_time || '',
        day_label: dayLabel(best.diff, raw.weekday, today),
        is_today: isToday,
        // 正在上课：今天、且已经开课但还没下课。页面据此标「进行中」
        is_ongoing: isToday &&
            nowMin >= minutesOf(raw.start_time) &&
            nowMin < minutesOf(raw.end_time),
        diff: best.diff
    }
}

// 把整个课表按「还有几天」排成一周的清单。
//
// 英雄卡只回答「下一节」，但它回答不了「这周还有几节、都什么时候」——
// 而那正是家长第二想问的。这里把剩下的都列出来，避免页面下方大片留白
// 却又不增加任何信息量。
//
// 与 pickNextLesson 的差别：那个只挑一条，这个全都要，且不排除
// 「今天已经上过」的时段 —— 家长可能想知道「今天上过了」这件事。
function buildWeekList(list, now) {
    var today = now.getDay() === 0 ? 7 : now.getDay()
    var nowMin = now.getHours() * 60 + now.getMinutes()
    var out = []

    ;(list || []).forEach(function (raw) {
        // 注意：diffOf 里的「今天已过点就顺延一周」在这里同样生效，
        // 所以列表里的 day_label 一律表示「下一次是这个时间」。
        // 今天 16:00 的课在 19:00 打开时会显示「下周四」—— 这是对的，
        // 家长要知道的是下次什么时候去，不是这节课上过了没有。
        var diff = diffOf(raw.weekday, raw.end_time, now)
        var isNow = diff === 0 && nowMin >= minutesOf(raw.start_time)
        out.push({
            session_id: raw.session_id,
            student_id: raw.student_id,
            class_name: raw.class_name || '',
            student_name: raw.student_name || '',
            teacher: raw.substitute_teacher || raw.teacher || '',
            room: raw.room || '',
            start_time: raw.start_time || '',
            end_time: raw.end_time || '',
            weekday_label: raw.weekday_label || WEEK[raw.weekday] || '',
            day_label: dayLabel(diff, raw.weekday, today),
            is_suspended: raw.status === 'suspended',
            // diff 已经是 0 说明这节课还没下课（过点的被推到 7 天了），
            // 再看一眼有没有到开课时间，就是「正在上」
            is_ongoing: isNow,
            diff: diff,
            _start: minutesOf(raw.start_time)
        })
    })

    // 同一时段被两个孩子的报名展开成两条时合并，否则同一个班会出现两次
    var merged = {}
    var order = []
    out.forEach(function (x) {
        var key = String(x.session_id)
        if (merged[key]) {
            // 兄弟俩同一个班：把名字拼起来
            if (x.student_name && merged[key].student_name.indexOf(x.student_name) < 0) {
                merged[key].student_name += '、' + x.student_name
            }
            return
        }
        merged[key] = x
        order.push(key)
    })

    var rows = order.map(function (k) { return merged[k] })
    rows.sort(function (a, b) {
        if (a.diff !== b.diff) return a.diff - b.diff
        return a._start - b._start
    })
    rows.forEach(function (r) { delete r._start })
    return rows
}

Page({
    data: {
        menu_list: MENU_LIST,

        logged: false,
        // 英雄卡的四种状态：
        //   loading   首次加载
        //   ready     有下一节课
        //   no_class  登录了但确实没排课（区别于加载失败）
        //   error     请求失败
        cardState: 'loading',
        nextLesson: null,
        // 这个班的课时额度。拿到就显示，没拿到就不显示 ——
        // 「剩余课时」是附加信息，不该因为它失败就把整张卡变成错误态
        hoursInfo: null,

        // 本周排课清单（含英雄卡里那条，标上「下次」）
        weekList: [],
        // 本周还有几节没上
        weekLeft: 0,

        // 是不是多孩家庭：是才在卡片上写孩子名字
        needStudentName: false
    },

    // 请求序号：onShow 每次切回本页都会重新拉，
    // 快速来回切 tab 时可能有多个请求交叉返回。
    // 只认最后一次发出的那个，避免旧数据盖掉新数据。
    _reqSeq: 0,

    onLoad() {
        this.setData({ logged: !!getApp().globalData.userInfo })
    },

    onShow() {
        track('page_view')   // page_id 自动取当前页 route；3s 去重
        var logged = !!getApp().globalData.userInfo
        this.setData({ logged: logged })

        if (logged) {
            this.fetchOverview()
        } else {
            // 未登录不请求：schedule 和 hours 都要求登录，
            // 硬拉只会拿回 401，而 utils/request 见到 401 会清 token
            // 并 reLaunch 到登录页 —— 用户只是切到一个 tab 就被踢走，很粗暴
            //
            // **必须 ++_reqSeq。** 用户可能在请求还没回来时就退出登录
            // （或换账号），那个请求带着旧 token 仍可能成功返回 ——
            // 不递增的话它的 seq 与当前 _reqSeq 相等，会把 cardState
            // 设回 'ready'，于是在已登出的页面上显示上一个账号的课表。
            this._reqSeq += 1
            this.setData({
                cardState: 'login',
                nextLesson: null,
                hoursInfo: null,
                // weekList / weekLeft 也要清。WXML 里虽然有 cardState 守着，
                // 但把上个账号的课表留在 data 里没有任何好处 ——
                // 哪天有人改判断条件，它就会漏出来。
                weekList: [],
                weekLeft: 0
            })
        }
    },

    // 下拉刷新：重新算一次「下一节课」。
    // 之前这个手势只是为了让下拉动画别一直转（菜单是本地配置，没东西可刷）；
    // 现在有真实数据了，它才真的有用 —— 家长在机构门口下拉一下，
    // 能看到这节课是不是已经过点了。
    onPullDownRefresh() {
        if (!this.data.logged) {
            wx.stopPullDownRefresh()
            return
        }
        this.fetchOverview().then(function () {
            wx.stopPullDownRefresh()
        })
    },

    // 并行拉课表与课时。
    //
    // 串行（先课表再按班查课时）要多一个来回，而这两个请求互相不依赖 ——
    // 课时拿不到只影响卡片上那两行数字，课表照常显示。
    // 所以 hours 失败就 catch 成 null，不阻断英雄卡。
    fetchOverview() {
        var that = this
        var seq = ++this._reqSeq

        // **已有数据时不切骨架屏。**
        // 下拉刷新会把 cardState 重新设成 'loading'，页面闪一下白卡再变回来，
        // 观感上像「刷新把数据弄丢了又找回来」。首次加载才需要骨架。
        // 判断用「是否已经渲染过结果」，不用 daily_list 那套 length 判断 ——
        // 这里 no_class 也是一种有效结果，同样不该被骨架盖掉。
        var hasRendered = this.data.cardState === 'ready' ||
            this.data.cardState === 'no_class'
        if (!hasRendered) {
            this.setData({ cardState: 'loading' })
        }

        var hoursReq = request({
            url: api.hours, showLoading: false, showError: false
        }).catch(function () { return null })

        return Promise.all([
            request({ url: api.schedule, showLoading: false, showError: false }),
            hoursReq
        ])
            .then(function (results) {
                if (seq !== that._reqSeq) return

                var res = results[0] || {}
                var hoursRes = results[1] || {}
                var list = res.schedule || []
                var hoursList = hoursRes.hours || []

                // 多孩判断：不同 student_id 有两个以上
                var ids = {}
                list.forEach(function (x) { if (x.student_id) ids[x.student_id] = true })
                var needStudentName = Object.keys(ids).length > 1

                var now = new Date()
                var next = pickNextLesson(list, now)
                var weekList = buildWeekList(list, now)
                // 本周还有几节：停课的不算，正在上的也不算（它已经开始了）
                var weekLeft = weekList.filter(function (x) {
                    return !x.is_suspended && !x.is_ongoing
                }).length

                if (!next) {
                    that.setData({
                        cardState: 'no_class',
                        nextLesson: null,
                        hoursInfo: null,
                        weekList: weekList,
                        weekLeft: weekLeft,
                        needStudentName: needStudentName
                    })
                    return
                }

                that.setData({
                    cardState: 'ready',
                    nextLesson: next,
                    hoursInfo: that.findHours(hoursList, next),
                    weekList: weekList,
                    weekLeft: weekLeft,
                    needStudentName: needStudentName
                })
            })
            .catch(function (err) {
                if (seq !== that._reqSeq) return
                // 401 实际上到不了这里 —— utils/request.js 在 reject 之前
                // 就已经无条件 reLaunch 到登录页了（`showError: false` 也拦不住，
                // 因为 reLaunch 那一行不在 `if (showError)` 里面）。
                // 保留这个分支只是兜底：万一以后 request.js 改了策略，
                // 这里也能把自己切成未登录态，不至于卡在骨架屏上。
                if (err && err.type === 'business' && err.code === 401) {
                    that.setData({
                        logged: false,
                        cardState: 'login',
                        nextLesson: null,
                        hoursInfo: null,
                        weekList: [],
                        weekLeft: 0
                    })
                    return
                }
                console.log('[学习服务] 加载失败:', err && err.type, err && err.msg)
                // 失败时也清掉旧数据。否则「上次成功拉到 3 节课 → 这次失败」
                // 会让「本周排课」继续显示上次的结果，而上方卡片写着「加载失败」，
                // 一屏之内自相矛盾。
                that.setData({
                    cardState: 'error',
                    nextLesson: null,
                    hoursInfo: null,
                    weekList: [],
                    weekLeft: 0
                })
            })
    },

    // 从课时列表里找出「这一节要上的班」的额度。
    //
    // **必须按 student_id + class_id 双匹配，不能只按 class_id。**
    // 兄弟姐妹报在同一个班时会有两条 enrollment，额度是各自独立的 ——
    // 只按 class_id 匹配会拿到另一个孩子的余额。
    //
    // 也**不把所有班的剩余加起来**：那会把别的课程的额度混进来，
    // 家长看到「还有 30 课时」而实际这个班只剩 2 节，反而误导。
    findHours(hoursList, next) {
        var hit = null
        ;(hoursList || []).forEach(function (h) {
            if (h.class_id === next.class_id && h.student_id === next.student_id) {
                hit = h
            }
        })
        if (!hit) return null

        return {
            remain: hit.remain,
            total: hit.total,
            used: hit.used,
            // 课时用完是个强信号，卡片上要显眼提示
            is_empty: hit.remain <= 0,
            unit_label: hit.unit_label || '课时'
        }
    },

    // 失败态重试
    onRetry() {
        if (!this.data.logged) {
            this.gotoLogin()
            return
        }
        this.fetchOverview()
    },

    gotoLogin() {
        wx.navigateTo({ url: '/pages/login/login?from=activity' })
    },

    gotoDetail() {
        var next = this.data.nextLesson
        if (!next) return
        track('next_lesson_click', {
            session_id: next.session_id,
            class_id: next.class_id,
            day_label: next.day_label
        })
        subscribe.silentRenew()
        wx.navigateTo({ url: '/subpackages/teach/schedule/schedule?from=card' })
    },

    // 点击：有效路径直接跳
    // menu_click 字段严格对齐 PM 契约：has_path(Boolean) + status ∈ 'online'|'coming'
    // 现在菜单里已经没有 coming 的项了，但字段保留 —— 前端埋点契约不随
    // 某一次改版变化，否则历史数据和之后的数据就没法放在一张表里看。
    onMenuTap(e) {
        var item = e.currentTarget.dataset.item
        var hasPath = !!item.path
        track('menu_click', {
            item_id: item.id,
            name: item.name,
            has_path: hasPath,
            status: hasPath ? 'online' : 'coming'
        })
        if (hasPath) {
            // 用户此前勾选过「总是保持以上选择」时，借这次点击静默续一次额度；
            // 未总是同意的用户这里不会自动弹订阅框。
            subscribe.silentRenew()
            wx.navigateTo({ url: item.path })
        }
    }
})
