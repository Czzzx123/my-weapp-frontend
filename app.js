App({
    // 用来存放用户登录信息，以后在任意页面，通过 var app = getApp() 都能取到当前app
    globalData: {
      userInfo: null,
      // 隐私协议状态，由 checkPrivacy() 填充
      privacy: null
    },

    // 登录成功后调用：把后端返回的 parent + children 归一成前端使用的 userInfo
    // 参数与 /user/login/ 、/user/bind_mobile/ 、/user/profile/ 、/user/update_profile/ 的返回体对齐
    initUserInfo: function(parent, children) {
      var p = parent || {}
      var list = children || []

      var info = {
        id: p.id || 0,
        // display_name 是后端算好的兜底结果：昵称 > 孩子名+家长 > 家长。
        // 前端不再自己拼，避免两处逻辑不一致。
        name: p.display_name || p.nickname || '家长',
        // nickname 保留「用户真实设置的值」，为空表示没设置过，用于判断要不要引导
        nickname: p.nickname || '',
        avatar: p.avatar || '',
        hasCustomProfile: !!p.has_custom_profile,
        role: p.role || 'parent',
        mobile: p.mobile || '',
        mobileMasked: this.maskMobile(p.mobile),
        children: list,
        // 常用派生值，避免每个页面都算一遍
        childCount: list.length,
        childName: list.length ? list[0].name : '',
        // 徽标用：一个孩子直接显示名字，多个显示「张小明 等 2 个孩子」
        childSummary: this.buildChildSummary(list)
      }

      this.globalData.userInfo = info
      // 保存到本地存储
      wx.setStorageSync('userInfo', info)
      return info
    },

    // 把接口返回的 parent/children 归一化后写回，供「我的」页面改完资料立即刷新用
    // profilePayload 就是接口的完整返回体
    applyProfilePayload: function(payload) {
      var data = payload || {}
      return this.initUserInfo(data.parent || {}, data.children || [])
    },

    // 孩子摘要文案
    buildChildSummary: function(children) {
      var list = children || []
      if (!list.length) return ''
      if (list.length === 1) return list[0].name || ''
      return (list[0].name || '') + ' 等 ' + list.length + ' 个孩子'
    },

    // 手机号脱敏：151****108
    maskMobile: function(mobile) {
      if (!mobile || mobile.length !== 11) return mobile || ''
      return mobile.slice(0, 3) + '****' + mobile.slice(-3)
    },

    // 退出功能
    logoutUserInfo:function(){
      wx.removeStorageSync('userInfo');
      wx.removeStorageSync('token');
      this.globalData.userInfo=null;
    },

    // 小程序一启动--》本地存储中有登录数据，用户就是登录状态
    onLaunch(){
      // 云开发与 Django 独立，正式版禁止连接测试环境。
      var cloudEnv = require('./config/settings').cloudEnv
      if (cloudEnv && wx.cloud && typeof wx.cloud.init === 'function') {
        try {
          if (wx.getAccountInfoSync().miniProgram.envVersion !== 'release') {
            wx.cloud.init({ env: cloudEnv, traceUser: false })
          }
        } catch (err) {
          console.warn('云开发初始化失败，继续使用 Django 接口', err)
        }
      }

      var info = wx.getStorageSync('userInfo')
      this.globalData.userInfo = info || null
      this.checkPrivacy()
    },

    // 隐私协议状态缓存在 globalData.privacy。
    //
    // 为什么要在启动时查一次：
    // 未同意隐私协议时，input type="nickname" 不会报错也不会触发官方弹窗，
    // 而是静默降级成 type="text"（官方明确说明的例外），用户完全无感知。
    // 组件被打开时再查一次也行，但会闪一下；启动时查好，弹层里就能直接显示提示条。
    //
    // 基础库 < 2.32.3 未集成隐私功能，这些接口不存在，当作「无需授权」处理。
    checkPrivacy: function() {
      var that = this
      if (typeof wx.getPrivacySetting !== 'function') {
        this.globalData.privacy = { needAuthorization: false, contractName: '' }
        return
      }
      wx.getPrivacySetting({
        success: function(res) {
          that.globalData.privacy = {
            needAuthorization: !!res.needAuthorization,
            contractName: res.privacyContractName || ''
          }
        },
        fail: function() {
          that.globalData.privacy = { needAuthorization: false, contractName: '' }
        }
      })
    }

  })
