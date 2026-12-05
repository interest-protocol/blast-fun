import { LaunchReviewFixture } from "../../LaunchReviewFixture";

export const metadata = {
  title: "Launch review layout fixture",
  robots: { index: false, follow: false },
};

/** `/launch` on its last step, in the real shell, so the step bar and the launching card can be measured against each other. */
export default function Page() {
  return <LaunchReviewFixture />;
}
