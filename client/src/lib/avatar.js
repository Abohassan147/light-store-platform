// One place to answer "what avatar does this user have?" — Google accounts
// carry a full avatarUrl, Discord accounts carry a CDN hash, and everyone
// else gets Discord's default embed avatar.
export function userAvatarUrl(user, size = 64) {
  if (user?.avatarUrl) return user.avatarUrl;
  if (user?.avatar && user?.discordId) {
    return `https://cdn.discordapp.com/avatars/${user.discordId}/${user.avatar}.png?size=${size}`;
  }
  return 'https://cdn.discordapp.com/embed/avatars/0.png';
}
