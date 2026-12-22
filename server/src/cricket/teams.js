// Fictional teams and players for the always-live demo match.
// Squad order is the batting order; the last five players bowl, index 5 keeps wicket.
export const DEMO_TEAMS = {
  teamA: 'Mumbai Monsoons',
  teamB: 'Chennai Cyclones',
  squads: {
    'Mumbai Monsoons': [
      'Aarav Mehta', 'Rohan Kulkarni', 'Vikram Iyer', 'Kabir Shah', 'Arjun Desai', 'Siddharth Rao',
      'Neel Patil', 'Ishaan Joshi', 'Dev Malhotra', 'Yash Bhonsle', 'Omkar Pawar',
    ],
    'Chennai Cyclones': [
      'Karthik Raman', 'Surya Narayanan', 'Pranav Subramanian', 'Vijay Krishnan', 'Ashok Balaji', 'Hari Prasad',
      'Gautham Selvam', 'Naveen Raghavan', 'Dinesh Murali', 'Arvind Swaminathan', 'Bala Senthil',
    ],
  },
};

export const KEEPER_INDEX = 5;
export const BOWLER_COUNT = 5;

export function bowlersOf(squad) {
  return squad.slice(-BOWLER_COUNT);
}
