export interface Locality {
  city: string;
  state: string;
  postcode: string;
}

export const localities: Record<
  'AU' | 'GB' | 'US',
  readonly Locality[]
> = {
  AU: [
    { city: 'Sydney', state: 'New South Wales', postcode: '2000' },
    { city: 'Parramatta', state: 'New South Wales', postcode: '2150' },
    { city: 'Newcastle', state: 'New South Wales', postcode: '2300' },
    { city: 'Wollongong', state: 'New South Wales', postcode: '2500' },
    { city: 'Melbourne', state: 'Victoria', postcode: '3000' },
    { city: 'Geelong', state: 'Victoria', postcode: '3220' },
    { city: 'Ballarat', state: 'Victoria', postcode: '3350' },
    { city: 'Bendigo', state: 'Victoria', postcode: '3550' },
    { city: 'Brisbane', state: 'Queensland', postcode: '4000' },
    { city: 'Cairns', state: 'Queensland', postcode: '4870' },
    { city: 'Townsville', state: 'Queensland', postcode: '4810' },
    { city: 'Toowoomba', state: 'Queensland', postcode: '4350' },
    { city: 'Adelaide', state: 'South Australia', postcode: '5000' },
    { city: 'Mount Gambier', state: 'South Australia', postcode: '5290' },
    { city: 'Perth', state: 'Western Australia', postcode: '6000' },
    { city: 'Bunbury', state: 'Western Australia', postcode: '6230' },
    { city: 'Hobart', state: 'Tasmania', postcode: '7000' },
    { city: 'Launceston', state: 'Tasmania', postcode: '7250' },
    { city: 'Darwin', state: 'Northern Territory', postcode: '0800' },
    { city: 'Alice Springs', state: 'Northern Territory', postcode: '0870' },
    { city: 'Canberra', state: 'Australian Capital Territory', postcode: '2601' }
  ],

  GB: [
    { city: 'London', state: 'England', postcode: 'SW1A 1AA' },
    { city: 'Manchester', state: 'England', postcode: 'M1 1AE' },
    { city: 'Birmingham', state: 'England', postcode: 'B1 1BB' },
    { city: 'Edinburgh', state: 'Scotland', postcode: 'EH1 1YZ' },
    { city: 'Cardiff', state: 'Wales', postcode: 'CF10 1EP' },
    { city: 'Belfast', state: 'Northern Ireland', postcode: 'BT1 5GS' }
  ],

  US: [
    { city: 'New York', state: 'New York', postcode: '10001' },
    { city: 'Los Angeles', state: 'California', postcode: '90012' },
    { city: 'San Francisco', state: 'California', postcode: '94102' },
    { city: 'Chicago', state: 'Illinois', postcode: '60601' },
    { city: 'Seattle', state: 'Washington', postcode: '98101' },
    { city: 'Boston', state: 'Massachusetts', postcode: '02108' },
    { city: 'Austin', state: 'Texas', postcode: '78701' },
    { city: 'Denver', state: 'Colorado', postcode: '80202' },
    { city: 'Miami', state: 'Florida', postcode: '33131' },
    { city: 'Phoenix', state: 'Arizona', postcode: '85004' }
  ]
};
