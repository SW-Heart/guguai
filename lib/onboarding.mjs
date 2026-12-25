// 只有新注册的用户带有这个标记；没有标记的老用户不会自动看到功能介绍。
export const onboardingPending = user => user?.preferences?.onboarding === true;
