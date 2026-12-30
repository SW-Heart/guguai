import { createHash } from 'node:crypto';
import { redeemCreditCode } from '../../lib/ledger.mjs';
import { publicPromotion } from '../../lib/promotions.mjs';
import { createLoginAttemptLimiter } from '../../lib/auth.mjs';
import { createFeedback, listMyFeedback } from '../../lib/feedback.mjs';
import { dispatchFeedbackNotification } from '../../lib/feishu.mjs';
import { createWechatOrder, queryWechatOrder, wechatOrderForUser, handleWechatNotification, refundWechatOrder } from '../../lib/wechat-payments.mjs';

const redemptionLimiter = createLoginAttemptLimiter({ maxAttempts:10, windowMs:10 * 60_000 });

// Refunds return cash against the account's whole balance, so they are handled
// by support rather than requested directly.
const REFUND_CONTACT_MESSAGE = '如需退款，请联系客服处理';

export function createAccountRouteHandler({
  selfServiceRefundEnabled = false,
  bodyForm,
  bodyJson,
  sendJson,
  sendText,
  requireUser,
  currentUser,
  parseCookies,
  port,
  publicReturnUrl,
  publicNotifyUrl,
  handleAlipayNotification,
  paymentReturnPage,
  queryPaymentOrder,
  paymentOrderForUser,
  createPaymentOrder,
  closePaymentOrder,
  refundPaymentOrder,
  queryPaymentRefund,
  configState,
  walletOf,
  currentPricing,
  recentCreditEntries,
  publicCreditEntry,
  creditPricing,
  llmRates,
  isApiSiteRequest = () => false,
  listNotifications,
  getNotification,
  unreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead,
  trialStatus = () => null,
  claimTrial = () => null,
} = {}) {
  return async function handleAccountRoute(req, res, url, { publicOnly = false } = {}) {
    if (url.pathname === '/api/payments/wechat/notify' && req.method === 'POST') {
      try {
        await handleWechatNotification(await bodyForm(req));
        sendText(res, 200, 'success');
      } catch (error) {
        console.warn('[wechat] notification rejected', { message: error.message });
        sendText(res, 200, 'fail');
      }
      return true;
    }
    if (url.pathname === '/api/payments/alipay/notify' && req.method === 'POST') {
      try {
        await handleAlipayNotification(await bodyForm(req));
        sendText(res, 200, 'success');
      } catch (error) {
        console.warn('[alipay] notification rejected', { message:error.message });
        sendText(res, 200, 'fail');
      }
      return true;
    }
    if ((url.pathname === '/payments/alipay/return' || url.pathname === '/payments/alipay/return/') && req.method === 'GET') {
      const user = currentUser(req);
      const outTradeNo = String(url.searchParams.get('out_trade_no') || '').trim();
      if (!user || !outTradeNo) {
        sendText(res, 200, paymentReturnPage(), 'text/html; charset=utf-8');
        return true;
      }
      let order = null;
      let error = '';
      try { order = (await queryPaymentOrder(user.id, outTradeNo)).order; }
      catch (queryError) {
        try { order = paymentOrderForUser(user.id, outTradeNo); } catch {}
        error = '支付结果暂时无法确认，请返回 GuGu AI 后刷新。';
      }
      sendText(res, 200, paymentReturnPage({ order, error }), 'text/html; charset=utf-8');
      return true;
    }
    if (publicOnly) return false;
    if (url.pathname === '/api/credits/redeem' && req.method === 'POST') {
      const user = requireUser(req, res);
      if (!user) return true;
      if (redemptionLimiter.isBlocked(req, user.id)) {
        sendJson(res, 429, { error:'尝试次数过多，请 10 分钟后再试' });
        return true;
      }
      const input = await bodyJson(req);
      try {
        // One field takes both kinds of code.
        const trial = await claimTrial(user.id, input?.code, req);
        sendJson(res, 200, trial ? { trial, balance:walletOf(user.id).balance } : await redeemCreditCode(user.id, input?.code));
      }
      catch (error) {
        if (error.statusCode === 400 || error.statusCode === 409) redemptionLimiter.recordFailure(req, user.id);
        throw error;
      }
      return true;
    }
    if (url.pathname === '/api/config' && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return true;
      const config = configState();
      const configVersion = createHash('sha1').update(JSON.stringify(config)).digest('base64url').slice(0, 20);
      sendJson(res, 200, url.searchParams.get('known') === configVersion ? { unchanged:true, configVersion } : { ...config, configVersion });
      return true;
    }
    if (url.pathname === '/api/credits' && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return true;
      const wallet = walletOf(user.id);
      const pricing = currentPricing();
      // Balance refreshes skip the history; the credit detail dialog asks for it.
      const summary = url.searchParams.get('view') === 'summary';
      const transactions = summary ? undefined : recentCreditEntries(user.id, 1000).map(publicCreditEntry);
      sendJson(res, 200, {
        ...wallet,
        pricing: {
          image:pricing.imagePerRequest,
          videoPerSecond:pricing.videoPerSecond,
          signupBonus:creditPricing.signupBonus,
          version:pricing.version,
          llmInputYuanPerMillion:llmRates.inputYuanPerMillion,
          llmOutputYuanPerMillion:llmRates.outputYuanPerMillion,
          yuanPerCredit:llmRates.yuanPerCredit,
        },
        promotion:publicPromotion(),
        trial:trialStatus(user.id),
        transactions,
      });
      return true;
    }
    if (url.pathname === '/api/payments/wechat/orders' && req.method === 'POST') {
      const user = requireUser(req, res);
      if (!user) return true;
      const input = await bodyJson(req);
      sendJson(res, 201, await createWechatOrder({ userId: user.id, amount: input.amount, credits: input.credits }));
      return true;
    }
    const wechatMatch = url.pathname.match(/^\/api\/payments\/wechat\/orders\/([A-Za-z0-9_-]+)(?:\/(query|refunds))?$/);
    if (wechatMatch && ((req.method === 'GET' && !wechatMatch[2]) || (req.method === 'POST' && wechatMatch[2]))) {
      const user = requireUser(req, res);
      if (!user) return true;
      const [, id, action] = wechatMatch;
      if (action === 'refunds' && !selfServiceRefundEnabled) { sendJson(res, 403, { error:REFUND_CONTACT_MESSAGE }); return true; }
      const result = action === 'query' ? await queryWechatOrder(user.id, id)
        : action === 'refunds' ? await refundWechatOrder(user.id, id, await bodyJson(req))
        : { order: wechatOrderForUser(user.id, id) };
      sendJson(res, 200, result);
      return true;
    }
    if (url.pathname === '/api/payments/alipay/orders' && req.method === 'POST') {
      const user = requireUser(req, res);
      if (!user) return true;
      const input = await bodyJson(req);
      const result = await createPaymentOrder({
        userId:user.id,
        credits:input.credits,
        returnUrl:publicReturnUrl(process.env, port),
        notifyUrl:publicNotifyUrl(process.env),
      });
      sendJson(res, 201, result);
      return true;
    }
    const alipayOrderMatch = url.pathname.match(/^\/api\/payments\/alipay\/orders\/([A-Za-z0-9_-]+)$/);
    if (alipayOrderMatch && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return true;
      sendJson(res, 200, { order:paymentOrderForUser(user.id, alipayOrderMatch[1]) });
      return true;
    }
    const alipayOrderActionMatch = url.pathname.match(/^\/api\/payments\/alipay\/orders\/([A-Za-z0-9_-]+)\/(query|close|refunds)$/);
    if (alipayOrderActionMatch && req.method === 'POST') {
      const user = requireUser(req, res);
      if (!user) return true;
      const [, outTradeNo, action] = alipayOrderActionMatch;
      if (action === 'query') { sendJson(res, 200, await queryPaymentOrder(user.id, outTradeNo)); return true; }
      if (action === 'close') { sendJson(res, 200, await closePaymentOrder(user.id, outTradeNo)); return true; }
      if (!selfServiceRefundEnabled) { sendJson(res, 403, { error:REFUND_CONTACT_MESSAGE }); return true; }
      sendJson(res, 200, await refundPaymentOrder(user.id, outTradeNo, await bodyJson(req)));
      return true;
    }
    const alipayRefundMatch = url.pathname.match(/^\/api\/payments\/alipay\/orders\/([A-Za-z0-9_-]+)\/refunds\/([A-Za-z0-9_-]+)$/);
    if (alipayRefundMatch && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return true;
      sendJson(res, 200, await queryPaymentRefund(user.id, alipayRefundMatch[1], alipayRefundMatch[2]));
      return true;
    }
    if (url.pathname === '/api/notifications' && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return true;
      sendJson(res, 200, listNotifications(user.id, { limit:url.searchParams.get('limit'), summary:url.searchParams.get('view') === 'summary', apiSite:isApiSiteRequest(req) }));
      return true;
    }
    const notificationMatch = url.pathname.match(/^\/api\/notifications\/([\w-]+)$/);
    if (notificationMatch && notificationMatch[1] !== 'read-all' && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return true;
      sendJson(res, 200, { item:getNotification(user.id, notificationMatch[1], { apiSite:isApiSiteRequest(req) }) });
      return true;
    }
    const notificationReadMatch = url.pathname.match(/^\/api\/notifications\/([\w-]+)\/read$/);
    if (notificationReadMatch && req.method === 'POST') {
      const user = requireUser(req, res);
      if (!user) return true;
      markNotificationRead(user.id, notificationReadMatch[1], { apiSite:isApiSiteRequest(req) });
      sendJson(res, 200, { ok:true, unreadCount:unreadNotificationCount(user.id, { apiSite:isApiSiteRequest(req) }) });
      return true;
    }
    if (url.pathname === '/api/feedback' && req.method === 'POST') {
      const user = requireUser(req, res);
      if (!user) return true;
      const input = await bodyJson(req, 20_000);
      const feedback = createFeedback(user.id, input);
      dispatchFeedbackNotification({ user, feedback });
      sendJson(res, 201, { feedback });
      return true;
    }
    if (url.pathname === '/api/feedback/mine' && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return true;
      sendJson(res, 200, { items:listMyFeedback(user.id) });
      return true;
    }
    if (url.pathname === '/api/notifications/read-all' && req.method === 'POST') {
      const user = requireUser(req, res);
      if (!user) return true;
      markAllNotificationsRead(user.id, { apiSite:isApiSiteRequest(req) });
      sendJson(res, 200, { ok:true, unreadCount:unreadNotificationCount(user.id, { apiSite:isApiSiteRequest(req) }) });
      return true;
    }
    return false;
  };
}
