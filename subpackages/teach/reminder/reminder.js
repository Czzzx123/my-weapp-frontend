import api from '../../../config/settings'
import request from '../../../utils/request'
import subscribe from '../../../utils/subscribe'
import { track } from '../../../utils/track'

Component({
    properties: { source: String },
    data: { title: '', busy: false, result: '', accepted: false },
    lifetimes: {
        attached() {
            this._active = true
            request({ url: api.notify_config, showLoading: false, showError: false })
                .then((config) => {
                    if (!this._active) return
                    this._items = subscribe.templates(config)
                    this.setData({ title: this._items.map(item => item.label).join('、') })
                })
                .catch(() => {
                    // 配置不可用时不显示入口，课表和请假照常使用。
                })
        },
        detached() { this._active = false }
    },
    methods: {
        onSubscribe() {
            if (!this._active || this.data.busy || !this.data.title) return
            const pending = subscribe.requestRemind(this._items)
            this.setData({ busy: true })
            pending.then((result) => {
                if (!this._active) return
                this.setData({
                    busy: false,
                    result: result.msg || '',
                    accepted: result.state === 'accept'
                })
                track('feedback_action', { type: 'subscribe_' + result.state, page_id: this.data.source })
            })
        }
    }
})
