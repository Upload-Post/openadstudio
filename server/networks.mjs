// The networks an ad can go to besides TikTok, and how their ads are told apart. Pure.
//
// TikTok's ads are kept as they always were (launch.mjs, launch/launch.json) and named by their scene: `dinner`. An ad
// anywhere else is named after its scene with the network in front, `x_dinner`, and a scene never has a `_` in its name:
// so one id says which ad it is on every page, in every question and to every agent.

export const AD_NETWORKS = {
  x: { id: 'x', name: 'X', manager: 'X Ads Manager', url: 'https://ads.x.com', prefix: 'x_', source: 'x' },
  pinterest: { id: 'pinterest', name: 'Pinterest', manager: 'Pinterest Ads Manager', url: 'https://ads.pinterest.com', prefix: 'pin_', source: 'pinterest' },
};

const SCENE = /^[a-z0-9-]{1,40}$/;
export const isNetwork = (value) => typeof value === 'string' && Object.hasOwn(AD_NETWORKS, value);

/** The network of an ad, by its id, or null for one of TikTok's and for what is no id. */
export function networkOfAd(id) {
  if (typeof id !== 'string') return null;
  return Object.values(AD_NETWORKS).find(({ prefix }) => id.startsWith(prefix) && SCENE.test(id.slice(prefix.length)))?.id ?? null;
}

/** The scene an ad was made of: the id without its network. */
export const sceneOf = (id) => {
  const network = networkOfAd(id);
  return network ? id.slice(AD_NETWORKS[network].prefix.length) : id;
};

/** The id of the ad a scene has, or would have, on a network. */
export const adIdOn = (network, scene) => `${AD_NETWORKS[network].prefix}${scene}`;
