// Adapters from Devvit's server runtime (`reddit`, `context`) to the ports the core logic uses.
import { context, reddit } from '@devvit/web/server';
import type { RedditPort } from './core/posts';
import { isRecord } from './core/parse';
import type { RequestInfo } from './routes/http';

type PostId = Parameters<typeof reddit.getPostById>[0];
type CommentId = Parameters<typeof reddit.getCommentById>[0];

const isPostId = (id: string): id is PostId => id.startsWith('t3_');
const isCommentId = (id: string): id is CommentId => id.startsWith('t1_');

export const devvitReddit: RedditPort = {
  submitPost: async ({ title, mazeId, fallbackText }) => {
    const post = await reddit.submitCustomPost({
      title,
      entry: 'default',
      postData: { mazeId },
      textFallback: { text: fallbackText },
    });
    return { id: post.id, url: post.url };
  },
  submitStickyComment: async (postId, text) => {
    if (!isPostId(postId)) throw new Error(`Bad post id: ${postId}`);
    const comment = await reddit.submitComment({
      id: postId,
      text,
      runAs: 'APP',
    });
    try {
      await comment.distinguish(true);
    } catch (err) {
      console.error('Could not sticky the app comment (continuing)', err);
    }
    return { id: comment.id };
  },
  editComment: async (commentId, text) => {
    if (!isCommentId(commentId))
      throw new Error(`Bad comment id: ${commentId}`);
    const comment = await reddit.getCommentById(commentId);
    await comment.edit({ text });
  },
  submitUserComment: async (postId, text) => {
    if (!isPostId(postId)) throw new Error(`Bad post id: ${postId}`);
    await reddit.submitComment({ id: postId, text, runAs: 'USER' });
  },
  subscribe: () => reddit.subscribeToCurrentSubreddit(),
};

export const devvitRequestInfo = (): RequestInfo => {
  const data: unknown = context.postData;
  const hint = isRecord(data) ? data['mazeId'] : undefined;
  return {
    postId: context.postId,
    mazeIdHint: typeof hint === 'string' ? hint : undefined,
    username: context.username,
    userId: context.userId,
    subredditName: context.subredditName,
  };
};
