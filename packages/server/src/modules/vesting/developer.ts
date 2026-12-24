import { LAUNCH_ROLES } from "../social/home/launch-roles.ts";

// A launch role requires a confirmed curve and follows the live fee cap.
// Presales name their own creator only when the schedule locks the sale token.
export const DEVELOPER = `CASE WHEN s.presale_id IS NOT NULL THEN sale.creator ELSE roles.dev END`;
export const DEVELOPER_JOINS = `LEFT JOIN ${LAUNCH_ROLES} roles ON roles.coin_type=s.coin_type
  LEFT JOIN chain_read_v1.presales sale ON sale.presale_id=s.presale_id AND sale.sale_token=s.coin_type`;
