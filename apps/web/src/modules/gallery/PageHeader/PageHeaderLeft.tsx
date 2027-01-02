import * as AvatarPrimitive from '@radix-ui/react-avatar'

import { siteConfig } from '~/config'
import { usePhotos } from '~/hooks/usePhotoViewer'

import { resolveSocialUrl, SocialIconButton } from './utils'

export const PageHeaderLeft = () => {
  const visiblePhotoCount = usePhotos().length

  const blogUrl = siteConfig.social?.blog
    ? resolveSocialUrl(siteConfig.social.blog, { baseUrl: 'https://' })
    : undefined
  const weiboUrl = siteConfig.social?.weibo
    ? resolveSocialUrl(siteConfig.social.weibo, { baseUrl: 'https://weibo.com/' })
    : undefined
  const twitterUrl = siteConfig.social?.twitter
    ? resolveSocialUrl(siteConfig.social.twitter, { baseUrl: 'https://x.com/', stripAt: true })
    : undefined
  const bilibiliUrl = siteConfig.social?.bilibili
    ? resolveSocialUrl(siteConfig.social.bilibili, { baseUrl: 'https://space.bilibili.com/' })
    : undefined
  const githubUrl = siteConfig.social?.github
    ? resolveSocialUrl(siteConfig.social.github, { baseUrl: 'https://github.com/' })
    : undefined
  const hasSocial = Boolean(weiboUrl || twitterUrl || bilibiliUrl || githubUrl)

  return (
    <div className="flex items-center gap-2">
      {siteConfig.author.avatar ? (
        <AvatarPrimitive.Root>
          <AvatarPrimitive.Image
            src={siteConfig.author.avatar}
            className="size-7 rounded-lg lg:size-8"
            alt={siteConfig.author.name}
          />
          <AvatarPrimitive.Fallback>
            <div className="flex size-7 items-center justify-center rounded-lg bg-white/10 lg:size-8">
              <i className="i-mingcute-camera-2-line text-sm text-white/60 lg:text-base" />
            </div>
          </AvatarPrimitive.Fallback>
        </AvatarPrimitive.Root>
      ) : (
        <div className="flex size-7 items-center justify-center rounded-lg bg-white/10 lg:size-8">
          <i className="i-mingcute-camera-2-line text-sm text-white/60 lg:text-base" />
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <h1 className="truncate text-sm font-semibold text-white lg:text-base">{siteConfig.name}</h1>
        <span className="text-xs text-white/40 lg:text-sm">{visiblePhotoCount}</span>
      </div>
      {(blogUrl || hasSocial) && (
        <div className="ml-1 flex items-center gap-1 border-l border-white/10 pl-2">
          {blogUrl && (
            <a
              href={blogUrl}
              className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-white/60 transition-colors duration-200 hover:bg-white/10 hover:text-white lg:h-7"
              title="Blog"
              aria-label="Blog"
            >
              <i className="i-mingcute-arrow-left-line text-xs" />
              <span>Blog</span>
            </a>
          )}
          {hasSocial && (
            <div className="hidden items-center gap-1 lg:flex">
              {weiboUrl && <SocialIconButton icon="i-mingcute-weibo-line" title="微博" href={weiboUrl} />}
              {twitterUrl && <SocialIconButton icon="i-mingcute-social-x-fill" title="X" href={twitterUrl} />}
              {bilibiliUrl && <SocialIconButton icon="i-mingcute-bilibili-fill" title="Bilibili" href={bilibiliUrl} />}
              {githubUrl && <SocialIconButton icon="i-mingcute-github-fill" title="GitHub" href={githubUrl} />}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
