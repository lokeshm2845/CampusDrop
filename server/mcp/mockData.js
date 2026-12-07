// Sample restaurants around a campus. All names are made up.
// Prices are roughly what we saw around our college on the app (Nov 2026), rounded.
// tags drive the planner: main / side / drink / dessert, plus spicy, late, share

const r = (id, name, cuisines, rating, eta, costForTwo, km, lateNight, items) => ({
  id, name, cuisines, avgRating: rating, eta, costForTwo, distanceKm: km, lateNight, items,
});
const i = (id, name, price, isVeg, tags = [], serves = 1) => ({ id, name, price, isVeg, tags, serves, inStock: true });

export const restaurants = [
  r('r101', 'Dum Pukht Biryani House', ['Biryani', 'Mughlai'], 4.3, 32, 400, 2.1, true, [
    i('m1011', 'Chicken Dum Biryani (half)', 189, false, ['main', 'spicy']),
    i('m1012', 'Veg Dum Biryani (half)', 149, true, ['main']),
    i('m1013', 'Paneer 65', 159, true, ['side', 'spicy']),
    i('m1014', 'Chicken 65', 179, false, ['side', 'spicy']),
    i('m1015', 'Mirchi ka Salan', 49, true, ['side', 'spicy']),
    i('m1016', 'Double ka Meetha', 69, true, ['dessert']),
    i('m1017', 'Family Pack Chicken Biryani (serves 3)', 469, false, ['main', 'share', 'spicy'], 3),
  ]),
  r('r102', 'Cheesy Corner Pizza Co.', ['Pizza', 'Fast Food'], 4.1, 28, 350, 1.4, true, [
    i('m1021', 'Margherita (medium)', 199, true, ['main', 'share'], 2),
    i('m1022', 'Peri Peri Paneer (medium)', 279, true, ['main', 'share', 'spicy'], 2),
    i('m1023', 'Chicken Tikka (medium)', 299, false, ['main', 'share', 'spicy'], 2),
    i('m1024', 'Garlic Breadsticks', 99, true, ['side']),
    i('m1025', 'Cheese Dip', 25, true, ['side']),
    i('m1026', 'Coke 500ml', 45, true, ['drink']),
    i('m1027', 'Choco Lava Cake', 79, true, ['dessert']),
  ]),
  r('r103', 'Annapurna Thali & Snacks', ['North Indian', 'Thali'], 4.4, 25, 200, 0.9, false, [
    i('m1031', 'Mini Thali (2 roti, dal, sabzi, rice)', 99, true, ['main']),
    i('m1032', 'Special Thali', 149, true, ['main']),
    i('m1033', 'Chole Bhature', 89, true, ['main', 'spicy']),
    i('m1034', 'Samosa (2 pcs)', 30, true, ['side', 'late']),
    i('m1035', 'Masala Chaas', 25, true, ['drink']),
    i('m1036', 'Gulab Jamun (2 pcs)', 40, true, ['dessert']),
  ]),
  r('r104', 'Wok This Way', ['Chinese', 'Momos'], 4.0, 30, 300, 1.8, true, [
    i('m1041', 'Veg Hakka Noodles', 119, true, ['main']),
    i('m1042', 'Chicken Schezwan Fried Rice', 159, false, ['main', 'spicy']),
    i('m1043', 'Veg Manchurian Gravy', 129, true, ['side', 'spicy']),
    i('m1044', 'Veg Steamed Momos (8)', 89, true, ['side', 'main']),
    i('m1045', 'Chicken Fried Momos (8)', 119, false, ['side', 'main', 'spicy']),
    i('m1046', 'Chilli Paneer Dry', 169, true, ['side', 'spicy']),
  ]),
  r('r105', 'Midnight Maggi Point', ['Snacks', 'Beverages'], 4.2, 18, 150, 0.6, true, [
    i('m1051', 'Masala Maggi', 59, true, ['main', 'late']),
    i('m1052', 'Cheese Maggi', 79, true, ['main', 'late']),
    i('m1053', 'Egg Maggi', 79, false, ['main', 'late']),
    i('m1054', 'Bun Maska', 35, true, ['side', 'late']),
    i('m1055', 'Kulhad Chai', 25, true, ['drink', 'late']),
    i('m1056', 'Cold Coffee', 69, true, ['drink']),
    i('m1057', 'Vada Pav (2)', 40, true, ['side', 'spicy', 'late']),
  ]),
  r('r106', 'Udupi Dosa Junction', ['South Indian'], 4.5, 26, 180, 1.1, false, [
    i('m1061', 'Masala Dosa', 79, true, ['main']),
    i('m1062', 'Mysore Masala Dosa', 99, true, ['main', 'spicy']),
    i('m1063', 'Idli Vada Combo', 69, true, ['main']),
    i('m1064', 'Filter Coffee', 30, true, ['drink']),
    i('m1065', 'Medu Vada (2)', 49, true, ['side']),
  ]),
  r('r107', 'Roll Call Kathi Rolls', ['Rolls', 'Fast Food'], 4.1, 24, 250, 1.3, true, [
    i('m1071', 'Paneer Tikka Roll', 109, true, ['main', 'spicy']),
    i('m1072', 'Chicken Tikka Roll', 129, false, ['main', 'spicy']),
    i('m1073', 'Egg Double Roll', 89, false, ['main']),
    i('m1074', 'Aloo Masala Roll', 69, true, ['main']),
    i('m1075', 'Peri Peri Fries', 79, true, ['side', 'spicy']),
    i('m1076', 'Lemon Iced Tea', 49, true, ['drink']),
  ]),
  r('r108', 'Sugar Rush Desserts', ['Desserts', 'Ice Cream'], 4.3, 22, 250, 1.6, true, [
    i('m1081', 'Brownie with Ice Cream', 129, true, ['dessert']),
    i('m1082', 'Birthday Cake 500g (Chocolate)', 449, true, ['dessert', 'share'], 6),
    i('m1083', 'Kulfi Falooda', 99, true, ['dessert']),
    i('m1084', 'Thick Shake - Oreo', 119, true, ['drink', 'dessert']),
  ]),
];

export const coupons = [
  { code: 'CAMPUS40', description: '₹40 off on orders above ₹299 in a CampusDrop window', minOrder: 299, flat: 40 },
  { code: 'GROUP10', description: '10% off (up to ₹75) on group carts with 3+ people', minPeople: 3, pct: 10, cap: 75 },
  { code: 'LATENIGHT', description: '₹25 off on the 12:30 AM drop', window: 'w0030', flat: 25, minOrder: 149 },
];

// dineout side - places for group outings, birthdays, club treats
export const dineoutPlaces = [
  { id: 'd201', name: 'The Terrace Cafe', area: 'Shirpur town', cuisines: ['Cafe', 'Continental'], avgRating: 4.4, costForTwo: 800, offer: 'Flat 20% off + student deal', km: 2.4, groupFriendly: true },
  { id: 'd202', name: 'Barbeque Junction', area: 'On the highway', cuisines: ['BBQ', 'North Indian'], avgRating: 4.2, costForTwo: 900, offer: '15% off on 6+ guests', km: 4.8, groupFriendly: true },
  { id: 'd203', name: 'Chai & Chatter', area: 'Near campus', cuisines: ['Cafe', 'Snacks'], avgRating: 4.1, costForTwo: 350, offer: '1+1 on beverages till 7 PM', km: 0.8, groupFriendly: true },
  { id: 'd204', name: 'Spice Route Family Restaurant', area: 'Shirpur town', cuisines: ['North Indian', 'Chinese'], avgRating: 4.0, costForTwo: 700, offer: 'Free dessert for birthdays', km: 1.9, groupFriendly: true },
  { id: 'd205', name: 'Khandeshi Rasoi', area: 'Shirpur town', cuisines: ['Khandeshi', 'Maharashtrian'], avgRating: 4.5, costForTwo: 500, offer: '10% off with DineCash', km: 3.1, groupFriendly: true },
];
