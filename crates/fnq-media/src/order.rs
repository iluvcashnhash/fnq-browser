//! Boxes that only count pictures say when one is decoded, not when it is shown. H.264 carries its own order.

use crate::codec::Avc;
use crate::{Packet, Time};

/// Gives every picture of one group the time at which it is shown: the times are there already, only not in this order.
/// The group begins with a picture that stands alone.
pub fn arrange(group: &mut [Packet], avc: &Avc, step: Time, split: impl Fn(&[u8]) -> Vec<&[u8]>) {
    let range = i64::from(avc.order_range());
    let (mut high, mut last) = (0i64, 0i64);
    let mut orders = Vec::with_capacity(group.len());
    for (n, p) in group.iter().enumerate() {
        let order = split(&p.data).into_iter().find_map(|piece| avc.order(piece));
        let order = match order {
            Some((low, new)) => {
                let low = i64::from(low);
                if new {
                    high = 0;
                } else if low < last && last - low >= range / 2 {
                    high += range;
                } else if low > last && low - last > range / 2 {
                    high -= range;
                }
                last = low;
                high + low
            }
            // Shown as it comes.
            None => n as i64 * 2,
        };
        orders.push(order);
    }
    let mut places: Vec<usize> = (0..group.len()).collect();
    places.sort_by_key(|n| orders[*n]);
    // Some files have empty places between the pictures, so the steps need not be even.
    let times: Vec<Time> = group.iter().map(|p| p.at.unwrap_or(0)).collect();
    for (place, n) in places.into_iter().enumerate() {
        group[n].at = Some(times[place]);
        group[n].lasts = Some(times.get(place + 1).map_or(step, |t| t - times[place]));
    }
}
